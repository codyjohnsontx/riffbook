using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Net.Http.Headers;
using Riffbook.Api.Data;

namespace Riffbook.Api.Library;

public static class Library
{
    private const int MaxTextLength = 200;

    // Room for the multipart boundary and headers around the largest file.
    private const long MaxRequestBytes = TabFile.MaxBytes + 64 * 1024;

    // The longest boundary the multipart standard allows.
    private const int MaxBoundaryLength = 70;

    private const string OneUploadAtATime = "upload";

    private const string TooLarge = "The file is larger than 10 MB.";

    public static void AddLibrary(this WebApplicationBuilder builder)
    {
        builder.Services.AddSingleton<TabReader>();

        // The host has 512 MB of memory, and an upload needs up to 10 MB in the API and 256 MB in
        // the reader. So one is handled at a time, and the others wait before their body is read.
        builder.Services.AddRateLimiter(options =>
        {
            options.AddConcurrencyLimiter(OneUploadAtATime, limit =>
            {
                limit.PermitLimit = 1;
                limit.QueueLimit = 10;
            });
            options.OnRejected = async (context, _) =>
            {
                context.HttpContext.Response.Headers.RetryAfter = "10";
                await Problem(
                    "Riffbook is busy with other uploads. Try again in a moment.",
                    StatusCodes.Status503ServiceUnavailable).ExecuteAsync(context.HttpContext);
            };
        });
    }

    public static void MapLibrary(this WebApplication app)
    {
        var tabs = app.MapGroup("/api/tabs");
        tabs.MapGet("", ListAsync);
        tabs.MapPost("", UploadAsync).RequireRateLimiting(OneUploadAtATime);
        tabs.MapGet("{id:guid}", GetAsync);
        tabs.MapPatch("{id:guid}", RenameAsync);
        tabs.MapDelete("{id:guid}", DeleteAsync);
        tabs.MapGet("{id:guid}/content", GetContentAsync);
        tabs.MapPut("{id:guid}/content", SaveContentAsync).RequireRateLimiting(OneUploadAtATime);
        tabs.MapPost("{id:guid}/last-played", MarkPlayedAsync);
    }

    /// <summary>The only way to a tab for a signed-in person, so another person's tab looks like one that does not exist.</summary>
    internal static IQueryable<Tab> TabsOf(this RiffbookDbContext db, ClaimsPrincipal user)
    {
        var ownerId = UserId(user);
        return db.Tabs.Where(tab => tab.OwnerId == ownerId);
    }

    internal static Guid UserId(ClaimsPrincipal user) => Guid.Parse(user.FindFirstValue(ClaimTypes.NameIdentifier)!);

    private static async Task<IResult> ListAsync(ClaimsPrincipal user, RiffbookDbContext db, CancellationToken cancel) =>
        Results.Ok(await db.TabsOf(user)
            .OrderByDescending(tab => tab.CreatedAtUtc).ThenBy(tab => tab.Id)
            .Select(tab => TabReply.From(tab)).ToListAsync(cancel));

    private static async Task<IResult> GetAsync(
        Guid id, ClaimsPrincipal user, RiffbookDbContext db, CancellationToken cancel) =>
        await db.TabsOf(user).Where(tab => tab.Id == id).Select(tab => TabReply.From(tab)).SingleOrDefaultAsync(cancel) is { } tab
            ? Results.Ok(tab)
            : NotFound();

    private static async Task<IResult> UploadAsync(
        HttpRequest request, ClaimsPrincipal user, RiffbookDbContext db, TabReader reader, CancellationToken cancel)
    {
        var (upload, problem) = await ReadUploadAsync(request, reader, cancel);
        if (upload is null)
        {
            return problem!;
        }

        var now = Now();
        var title = Clean(upload.Reading.Title);
        title = title.Length > 0 ? title : Clean(Path.GetFileNameWithoutExtension(upload.FileName));
        var tab = new Tab
        {
            Id = Guid.CreateVersion7(),
            OwnerId = UserId(user),
            Title = title.Length > 0 ? Shorten(title) : "Untitled",
            Artist = Clean(upload.Reading.Artist) is { Length: > 0 } artist ? Shorten(artist) : null,
            Instruments = upload.Reading.Instruments,
            Tunings = upload.Reading.Tunings,
            SourceFormat = upload.Reading.Format,
            CreatedAtUtc = now,
            UpdatedAtUtc = now,
        };
        db.Add(tab);
        db.Add(new TabContent
        {
            Id = Guid.CreateVersion7(),
            TabId = tab.Id,
            Kind = TabContentKind.Original,
            Format = upload.Reading.Format,
            Bytes = upload.Bytes,
            Sha256 = SHA256.HashData(upload.Bytes),
        });
        await db.SaveChangesAsync(cancel);

        return Results.Created($"/api/tabs/{tab.Id}", new SavedReply(TabReply.From(tab), upload.AudioRemoved));
    }

    private static async Task<IResult> RenameAsync(
        Guid id, RenameRequest rename, ClaimsPrincipal user, RiffbookDbContext db, CancellationToken cancel)
    {
        var title = rename.Title is null ? null : Clean(rename.Title);
        var artist = rename.Artist is null ? null : Clean(rename.Artist);
        if (title is "")
        {
            return Problem("The title cannot be empty.", StatusCodes.Status400BadRequest);
        }

        if (title?.Length > MaxTextLength || artist?.Length > MaxTextLength)
        {
            return Problem(
                $"The title and the artist can have at most {MaxTextLength} characters.", StatusCodes.Status400BadRequest);
        }

        var now = Now();
        var clearArtist = artist is "";
        await db.TabsOf(user).Where(tab => tab.Id == id).ExecuteUpdateAsync(set => set
            .SetProperty(tab => tab.Title, tab => title ?? tab.Title)
            .SetProperty(tab => tab.Artist, tab => clearArtist ? null : artist ?? tab.Artist)
            .SetProperty(tab => tab.UpdatedAtUtc, now), cancel);
        return await GetAsync(id, user, db, cancel);
    }

    private static async Task<IResult> DeleteAsync(
        Guid id, ClaimsPrincipal user, RiffbookDbContext db, CancellationToken cancel) =>
        await db.TabsOf(user).Where(tab => tab.Id == id).ExecuteDeleteAsync(cancel) == 0
            ? NotFound()
            : Results.NoContent();

    private static async Task<IResult> MarkPlayedAsync(
        Guid id, ClaimsPrincipal user, RiffbookDbContext db, CancellationToken cancel) =>
        await db.TabsOf(user).Where(tab => tab.Id == id)
            .ExecuteUpdateAsync(set => set.SetProperty(tab => tab.LastPlayedAtUtc, Now()), cancel) == 0
            ? NotFound()
            : Results.NoContent();

    private static async Task<IResult> GetContentAsync(
        Guid id, string? kind, ClaimsPrincipal user, HttpResponse response, RiffbookDbContext db, CancellationToken cancel)
    {
        if (kind is not (null or "current" or "original"))
        {
            return Problem("The kind must be current or original.", StatusCodes.Status400BadRequest);
        }

        // Until an edit is saved there is no Current row, and the original is the current content.
        var content = await db.TabsOf(user).Where(tab => tab.Id == id)
            .SelectMany(tab => db.TabContents.Where(c => c.TabId == tab.Id))
            .Where(c => kind != "original" || c.Kind == TabContentKind.Original)
            .OrderBy(c => c.Kind == TabContentKind.Current ? 0 : 1)
            .Select(c => new { c.Format, c.Bytes })
            .FirstOrDefaultAsync(cancel);
        if (content is null)
        {
            return NotFound();
        }

        // An uploaded file must never open as a page on Riffbook's own address.
        response.Headers.XContentTypeOptions = "nosniff";
        response.Headers.ContentDisposition = "attachment";
        response.Headers["X-Tab-Format"] = TabReply.FormatName(content.Format);
        return Results.Bytes(content.Bytes, "application/octet-stream");
    }

    private static async Task<IResult> SaveContentAsync(
        Guid id, HttpRequest request, ClaimsPrincipal user, RiffbookDbContext db, TabReader reader, CancellationToken cancel)
    {
        if (!await db.TabsOf(user).AnyAsync(tab => tab.Id == id, cancel))
        {
            return NotFound();
        }

        var (upload, problem) = await ReadUploadAsync(request, reader, cancel);
        if (upload is null)
        {
            return problem!;
        }

        // The update locks the tab's row, so saves of one tab run one after the other and the
        // tab cannot be deleted before its content is written.
        await using var transaction = await db.Database.BeginTransactionAsync(cancel);
        var updated = await db.TabsOf(user).Where(tab => tab.Id == id).ExecuteUpdateAsync(set => set
            .SetProperty(tab => tab.Instruments, upload.Reading.Instruments)
            .SetProperty(tab => tab.Tunings, upload.Reading.Tunings)
            .SetProperty(tab => tab.UpdatedAtUtc, Now()), cancel);
        if (updated == 0)
        {
            return NotFound();
        }

        await db.TabContents.Where(c => c.TabId == id && c.Kind == TabContentKind.Current).ExecuteDeleteAsync(cancel);
        db.Add(new TabContent
        {
            Id = Guid.CreateVersion7(),
            TabId = id,
            Kind = TabContentKind.Current,
            Format = upload.Reading.Format,
            Bytes = upload.Bytes,
            Sha256 = SHA256.HashData(upload.Bytes),
        });
        await db.SaveChangesAsync(cancel);
        var reply = await db.TabsOf(user).Where(tab => tab.Id == id).Select(tab => TabReply.From(tab)).SingleAsync(cancel);
        await transaction.CommitAsync(cancel);

        return Results.Ok(new SavedReply(reply, upload.AudioRemoved));
    }

    /// <summary>Takes the first file of a multipart form and checks it. Returns the upload or the refusal.</summary>
    private static async Task<(Upload? Upload, IResult? Problem)> ReadUploadAsync(
        HttpRequest request, TabReader reader, CancellationToken cancel)
    {
        if (request.ContentLength > MaxRequestBytes)
        {
            return (null, Problem(TooLarge, StatusCodes.Status413PayloadTooLarge));
        }

        // The next upload waits for this one, so a slow sender must not keep it waiting for long.
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(cancel);
        limit.CancelAfter(TimeSpan.FromSeconds(
            request.HttpContext.RequestServices.GetRequiredService<IConfiguration>().GetValue("UploadTimeoutSeconds", 60.0)));

        string? fileName = null;
        byte[]? bytes = null;
        try
        {
            if (MediaTypeHeaderValue.TryParse(request.ContentType, out var type)
                && type.MediaType.Equals("multipart/form-data", StringComparison.OrdinalIgnoreCase)
                && HeaderUtilities.RemoveQuotes(type.Boundary) is { Length: > 0 and <= MaxBoundaryLength } boundary)
            {
                var form = new MultipartReader(boundary.Value!, request.Body) { BodyLengthLimit = MaxRequestBytes };
                while (fileName is null && await form.ReadNextSectionAsync(limit.Token) is { } section)
                {
                    if (section.AsFileSection() is { FileStream: { } stream } file)
                    {
                        fileName = Clean(file.FileName);
                        bytes = await ReadUpToLimitAsync(stream, limit.Token);
                    }
                }
            }
        }
        catch (Exception error) when (error is BadHttpRequestException { StatusCode: StatusCodes.Status408RequestTimeout }
            || (error is OperationCanceledException && !cancel.IsCancellationRequested))
        {
            return (null, Problem("The upload took too long to arrive.", StatusCodes.Status408RequestTimeout));
        }
        catch (Exception error) when (error is IOException or InvalidDataException)
        {
            // Includes the server's own refusal of a body that is cut off or too long.
            return (error as BadHttpRequestException)?.StatusCode == StatusCodes.Status413PayloadTooLarge
                ? (null, Problem(TooLarge, StatusCodes.Status413PayloadTooLarge))
                : (null, Problem("The upload is incomplete or malformed.", StatusCodes.Status400BadRequest));
        }

        if (fileName is null)
        {
            return (null, Problem("Send one file as multipart/form-data.", StatusCodes.Status400BadRequest));
        }

        if (bytes is null)
        {
            return (null, Problem(TooLarge, StatusCodes.Status413PayloadTooLarge));
        }

        var reading = await reader.ReadAsync(fileName, bytes, cancel);
        return reading.Error is { } refusal
            ? (null, Problem(refusal, StatusCodes.Status422UnprocessableEntity))
            : (new Upload(fileName, reading.WithoutAudio ?? bytes, reading), null);
    }

    /// <summary>Stops as soon as the file passes the limit, so a larger body is never held in memory.</summary>
    private static async Task<byte[]?> ReadUpToLimitAsync(Stream stream, CancellationToken cancel)
    {
        using var copy = new MemoryStream();
        var buffer = new byte[81920];
        int read;
        while ((read = await stream.ReadAsync(buffer, cancel)) > 0)
        {
            if (copy.Length + read > TabFile.MaxBytes)
            {
                return null;
            }

            copy.Write(buffer, 0, read);
        }

        return copy.ToArray();
    }

    /// <summary>
    /// Postgres refuses the null character, and alphaTab puts non-breaking spaces in MusicXML
    /// titles, which a search for the typed words would miss.
    /// </summary>
    private static string Clean(string text)
    {
        var clean = new StringBuilder(text.Length);
        foreach (var rune in text.EnumerateRunes())
        {
            clean.Append(Rune.IsControl(rune) || Rune.IsWhiteSpace(rune) ? " " : rune.ToString());
        }

        return clean.ToString().Trim();
    }

    private static string Shorten(string text)
    {
        if (text.Length <= MaxTextLength)
        {
            return text;
        }

        var end = char.IsHighSurrogate(text[MaxTextLength - 1]) ? MaxTextLength - 1 : MaxTextLength;
        return text[..end];
    }

    // Postgres keeps microseconds, so the reply to a save and a later read show the same time.
    internal static DateTime Now()
    {
        var now = DateTime.UtcNow;
        return now.AddTicks(-(now.Ticks % TimeSpan.TicksPerMicrosecond));
    }

    internal static IResult NotFound() => Problem("There is no such tab.", StatusCodes.Status404NotFound);

    private static IResult Problem(string detail, int statusCode) => Results.Problem(detail, statusCode: statusCode);

    /// <summary>Bytes are what gets stored: the file as sent, or its GP7 export without audio.</summary>
    private sealed record Upload(string FileName, byte[] Bytes, TabReading Reading)
    {
        public bool AudioRemoved => Reading.WithoutAudio is not null;
    }
}
