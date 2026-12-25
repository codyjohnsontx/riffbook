using System.Buffers.Text;
using System.Security.Claims;
using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Riffbook.Api.Data;

namespace Riffbook.Api.Library;

/// <summary>One tab shared by link: its owner makes and ends the link, and anyone with it can read the tab.</summary>
public static class Sharing
{
    public static void MapSharing(this WebApplication app)
    {
        app.MapPost("/api/tabs/{id:guid}/share", ShareAsync);
        app.MapDelete("/api/tabs/{id:guid}/share", StopSharingAsync);
        app.MapGet("/api/shared/{token}", GetSharedAsync).AllowAnonymous();
    }

    private static async Task<IResult> ShareAsync(
        Guid id, ClaimsPrincipal user, RiffbookDbContext db, CancellationToken cancel)
    {
        var newToken = Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(16));

        // One statement, so requests at the same moment get the same link. The update changes
        // nothing; it makes RETURNING answer with the active link when there already is one.
        // The lock keeps the tab from being deleted before its link is written.
        var tokens = await db.Database.SqlQuery<string>(
            $"""
            INSERT INTO "ShareLink" ("Id", "TabId", "Token", "CreatedAtUtc")
            SELECT {Guid.CreateVersion7()}, "Id", {newToken}, {Library.Now()}
            FROM "Tab" WHERE "Id" = {id} AND "OwnerId" = {Library.UserId(user)}
            FOR KEY SHARE
            ON CONFLICT ("TabId") WHERE "RevokedAtUtc" IS NULL DO UPDATE SET "Token" = "ShareLink"."Token"
            RETURNING "Token"
            """).ToListAsync(cancel);
        return tokens is [var token] ? Results.Ok(new ShareReply(token)) : Library.NotFound();
    }

    private static async Task<IResult> StopSharingAsync(
        Guid id, ClaimsPrincipal user, RiffbookDbContext db, CancellationToken cancel)
    {
        if (!await db.TabsOf(user).AnyAsync(tab => tab.Id == id, cancel))
        {
            return Library.NotFound();
        }

        await db.ShareLinks.Where(link => link.TabId == id && link.RevokedAtUtc == null)
            .ExecuteUpdateAsync(set => set.SetProperty(link => link.RevokedAtUtc, Library.Now()), cancel);
        return Results.NoContent();
    }

    private static async Task<IResult> GetSharedAsync(
        string token, HttpResponse response, RiffbookDbContext db, CancellationToken cancel)
    {
        // A stored copy would outlive the link.
        response.Headers.CacheControl = "no-store";

        // Until an edit is saved there is no Current row, and the original is the current content.
        var shared = await db.ShareLinks.Where(link => link.Token == token && link.RevokedAtUtc == null)
            .Join(db.Tabs, link => link.TabId, tab => tab.Id, (_, tab) => tab)
            .SelectMany(
                tab => db.TabContents.Where(c => c.TabId == tab.Id),
                (tab, c) => new { tab.Title, c.Kind, c.Format, c.Bytes })
            .OrderBy(c => c.Kind == TabContentKind.Current ? 0 : 1)
            .FirstOrDefaultAsync(cancel);
        return shared is null
            ? Results.Problem("This link no longer works.", statusCode: StatusCodes.Status404NotFound)
            : Results.Ok(new SharedTabReply(shared.Title, TabReply.FormatName(shared.Format), shared.Bytes));
    }
}
