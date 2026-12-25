using System.IO.Compression;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Riffbook.Api.Data;
using Riffbook.Api.Library;
using Riffbook.Api.Tests.Fixtures;

namespace Riffbook.Api.Tests;

/// <summary>What the library makes of good, broken, hostile and oversized files.</summary>
public sealed class UploadTests(PostgresDatabase database) : LibraryTestBase(database), IClassFixture<PostgresDatabase>
{
    private const int TenMegabytes = 10 * 1024 * 1024;

    [Theory]
    [InlineData("gp3", "gp3")]
    [InlineData("gp4", "gp4")]
    [InlineData("gp5", "gp5")]
    [InlineData("gpx", "gpx")]
    [InlineData("gp", "gp")]
    [InlineData("musicxml", "musicxml")]
    [InlineData("xml", "musicxml")]
    [InlineData("mxl", "musicxml")]
    [InlineData("alphatex", "alphatex")]
    public async Task Upload_reads_the_details_and_keeps_the_file_as_it_is(string extension, string format)
    {
        using var client = await SignInAsync();
        var bytes = TwoBarWalk.As(extension);

        using var response = await UploadAsync(client, $"walk.{extension.ToUpperInvariant()}", bytes);

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var saved = await ReadAsync<SavedReply>(response);
        Assert.False(saved.AudioRemoved);
        Assert.Equal($"/api/tabs/{saved.Tab.Id}", response.Headers.Location?.OriginalString);
        Assert.Equal("Two Bar Walk", saved.Tab.Title);
        Assert.Equal("Riffbook Tests", saved.Tab.Artist);
        Assert.Equal("Guitar, Bass", saved.Tab.Instruments);
        Assert.Equal("Dropped D, Standard", saved.Tab.Tunings);
        Assert.Equal(format, saved.Tab.SourceFormat);
        Assert.False(saved.Tab.IsDraft);
        Assert.Null(saved.Tab.LastPlayedAtUtc);
        Assert.Equal(DateTime.UtcNow, saved.Tab.CreatedAtUtc, TimeSpan.FromMinutes(5));
        Assert.Equal(saved.Tab, await GetTabAsync(client, saved.Tab.Id));

        foreach (var query in new[] { "", "?kind=current", "?kind=original" })
        {
            await AssertContentAsync(client, saved.Tab.Id, query, format, bytes);
        }

        await using var db = Database.CreateContext();
        var content = await db.TabContents.SingleAsync(c => c.TabId == saved.Tab.Id, Cancel);
        Assert.Equal(TabContentKind.Original, content.Kind);
        Assert.Equal(SHA256.HashData(bytes), content.Sha256);
    }

    [Fact]
    public async Task Accented_title_in_a_GP5_file_is_read_as_windows_1252()
    {
        using var client = await SignInAsync();
        var bytes = TwoBarWalk.As("gp5");
        bytes[bytes.AsSpan().IndexOf("Two Bar Walk"u8) + "Two B".Length] = 0xE4;

        using var response = await UploadAsync(client, "walk.gp5", bytes);

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var saved = await ReadAsync<SavedReply>(response);
        Assert.Equal("Two B\u00E4r Walk", saved.Tab.Title);
        await AssertContentAsync(client, saved.Tab.Id, "", "gp5", bytes);
    }

    [Fact]
    public async Task AlphaTex_with_a_byte_order_mark_is_read_and_kept_as_it_is()
    {
        using var client = await SignInAsync();
        byte[] bytes = [0xEF, 0xBB, 0xBF, .. TwoBarWalk.As("alphatex")];

        using var response = await UploadAsync(client, "walk.alphatex", bytes);

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var saved = await ReadAsync<SavedReply>(response);
        Assert.Equal("Two Bar Walk", saved.Tab.Title);
        await AssertContentAsync(client, saved.Tab.Id, "", "alphatex", bytes);
    }

    [Fact]
    public async Task Embedded_audio_is_not_stored_and_the_reply_says_so()
    {
        using var client = await SignInAsync();
        var audio = RandomNumberGenerator.GetBytes(20_000);
        var bytes = TwoBarWalk.Gp(audio);
        Assert.Contains(EntryNames(bytes), name => name.StartsWith("Content/Assets/", StringComparison.Ordinal));

        using var response = await UploadAsync(client, "walk.gp", bytes);

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var saved = await ReadAsync<SavedReply>(response);
        Assert.True(saved.AudioRemoved);
        Assert.Equal("Two Bar Walk", saved.Tab.Title);
        var (format, stored) = await GetContentAsync(client, saved.Tab.Id, "?kind=original");
        Assert.Equal("gp", format);
        Assert.DoesNotContain(EntryNames(stored), name => name.StartsWith("Content/Assets/", StringComparison.Ordinal));
        Assert.Equal(-1, stored.AsSpan().IndexOf(audio.AsSpan(0, 32)));

        // The stored file is a tab in its own right, now without audio.
        using var again = await UploadAsync(client, "again.gp", stored);
        Assert.False((await ReadAsync<SavedReply>(again)).AudioRemoved);
    }

    [Fact]
    public async Task Audio_that_the_score_does_not_mention_is_dropped_too()
    {
        using var client = await SignInAsync();
        using var plain = new ZipArchive(new MemoryStream(TwoBarWalk.As("gp")));
        var file = TwoBarWalk.Zip(
            [.. plain.Entries.Where(entry => entry.Length > 0).Select(entry => (entry.FullName, ReadEntry(entry))),
                ("Content/Assets/take.mp3", new byte[1000])]);

        using var response = await UploadAsync(client, "walk.gp", file);

        var saved = await ReadAsync<SavedReply>(response);
        Assert.True(saved.AudioRemoved);
        var (_, stored) = await GetContentAsync(client, saved.Tab.Id, "");
        Assert.DoesNotContain("Content/Assets/take.mp3", EntryNames(stored));
    }

    [Theory]
    [InlineData("\\title \"\"", "my riff.alphatex", "my riff")]
    [InlineData("\\title \"  \"", " .alphatex", "Untitled")]
    [InlineData("\\title \"Kept\"", "my riff.alphatex", "Kept")]
    public async Task Title_comes_from_the_file_or_else_its_name(string header, string fileName, string expected)
    {
        using var client = await SignInAsync();

        using var response = await UploadAsync(client, fileName, Encoding.UTF8.GetBytes($"{header} . 3.3.4"));

        var saved = await ReadAsync<SavedReply>(response);
        Assert.Equal(expected, saved.Tab.Title);
        Assert.Null(saved.Tab.Artist);
    }

    [Theory]
    [InlineData("\\tuning A4 E4 C4 G4", 25, "Ukulele", "G C E A")]
    [InlineData("\\tuning E4 B3 G3 D3 A2 E2", 25, "Guitar", "Standard")]
    [InlineData("\\tuning G2 D2 A1 E1 B0", 33, "Bass", "Standard")]
    [InlineData("\\tuning C3 G2 D2 A1 E1 B0", 33, "Bass", "Standard")]
    [InlineData("\\tuning D4 A3 G3 D3 A2 D2", 25, "Guitar", "DADGAD")]
    [InlineData("\\tuning E4 B3 G3 D3 A2 C#2", 25, "Guitar", "Db A D G B E")]
    public async Task Instruments_and_tunings_are_named(string tuning, int program, string instrument, string name)
    {
        using var client = await SignInAsync();

        using var response = await UploadAsync(
            client, "riff.alphatex", Encoding.UTF8.GetBytes($"\\instrument {program} {tuning} . 3.3.4"));

        var saved = await ReadAsync<SavedReply>(response);
        Assert.Equal((instrument, name), (saved.Tab.Instruments, saved.Tab.Tunings));
    }

    [Theory]
    [InlineData(0, "Piano, Bass")]
    [InlineData(40, "Other, Bass")]
    public async Task Track_with_strings_but_another_sound_is_not_a_guitar(int program, string instruments)
    {
        using var client = await SignInAsync();
        var bytes = TwoBarWalk.As("gp5");

        // The channel table holds the program as four bytes, then the volume and the balance.
        bytes[bytes.AsSpan().IndexOf(new byte[] { 27, 0, 0, 0, 13, 8 })] = (byte)program;

        using var response = await UploadAsync(client, "walk.gp5", bytes);

        var saved = await ReadAsync<SavedReply>(response);
        Assert.Equal((instruments, "Standard"), (saved.Tab.Instruments, saved.Tab.Tunings));
    }

    [Fact]
    public async Task MusicXML_without_a_sound_is_named_by_its_strings()
    {
        using var client = await SignInAsync();
        var named = Encoding.UTF8.GetString(TwoBarWalk.As("musicxml"));
        var silent = Regex.Replace(named, "<midi-program>.*?</midi-program>", "");
        Assert.NotEqual(named, silent);

        using var response = await UploadAsync(client, "walk.musicxml", Encoding.UTF8.GetBytes(silent));

        var saved = await ReadAsync<SavedReply>(response);
        Assert.Equal(("Guitar, Bass", "Dropped D, Standard"), (saved.Tab.Instruments, saved.Tab.Tunings));
    }

    public static TheoryData<string, string, byte[]> BadFiles()
    {
        byte[] Text(string text) => Encoding.UTF8.GetBytes(text);
        byte[] Half(string extension) => TwoBarWalk.As(extension) is var whole ? whole[..(whole.Length / 2)] : [];
        byte[] Mxl(string rootFiles, string extra) => TwoBarWalk.Zip(
            ("META-INF/container.xml", Text($"<container><rootfiles>{rootFiles}</rootfiles></container>")),
            ("score.xml", TwoBarWalk.As("musicxml")),
            (extra, new byte[1000]));
        var random = new byte[5000];
        new Random(1).NextBytes(random);

        return new()
        {
            { "empty", "walk.gp5", [] },
            { "random bytes", "walk.gp5", random },
            { "random text", "walk.alphatex", random },
            { "not alphaTex", "walk.alphatex", Text("Dear diary, today I played guitar.") },
            { "unknown ending", "walk.pdf", TwoBarWalk.As("gp5") },
            { "LaTeX ending", "walk.tex", TwoBarWalk.As("alphatex") },
            { "no ending", "walk", TwoBarWalk.As("gp5") },
            { "GP5 named GPX", "walk.gpx", TwoBarWalk.As("gp5") },
            { "GP5 named GP4", "walk.gp4", TwoBarWalk.As("gp5") },
            { "GP7 named MXL", "walk.mxl", TwoBarWalk.As("gp") },
            { "MusicXML named GP", "walk.gp", TwoBarWalk.As("musicxml") },
            { "MusicXML named alphaTex", "walk.alphatex", TwoBarWalk.As("musicxml") },
            { "cut GP3", "walk.gp3", Half("gp3") },
            { "cut GP4", "walk.gp4", Half("gp4") },
            { "cut GP5", "walk.gp5", Half("gp5") },
            { "cut GPX", "walk.gpx", Half("gpx") },
            { "cut GP7", "walk.gp", Half("gp") },
            { "cut MusicXML", "walk.musicxml", Half("musicxml") },
            { "cut MXL", "walk.mxl", Half("mxl") },
            { "GP5 header only", "walk.gp5", Text("\u0018FICHIER GUITAR PRO v5.10") },
            { "zip without a score", "walk.gp", TwoBarWalk.Zip(("notes.txt", Text("hello"))) },
            { "other XML", "walk.xml", Text("<html><body>hello</body></html>") },
            { "alphaTex space", "walk.alphatex", Text(" ") },
            { "alphaTex comment", "walk.alphatex", Text("// just a comment") },
            { "alphaTex title", "walk.alphatex", Text("\\title \"Foo\"") },
            { "MXL with audio", "walk.mxl", Mxl("""<rootfile full-path="score.xml"/>""", "song.MP3") },
            { "MXL with WebM audio", "walk.mxl", Mxl("""<rootfile full-path="score.xml"/>""", "song.webm") },
            { "MXL listing audio", "walk.mxl", Mxl(
                """<rootfile full-path="score.xml"/><rootfile full-path="take" media-type="audio/mpeg"/>""", "take") },
            { "deeply nested XML", "walk.xml", Text(string.Concat(Enumerable.Repeat("<a>", 500_000))) },
            { "entity bomb", "walk.xml", Text(EntityBomb()) },
            { "zip bomb", "walk.gp", TwoBarWalk.Zip(("Content/score.gpif", new byte[200_000_000])) },
            { "zip bomb in many files", "walk.gp", TwoBarWalk.Zip(
                [("Content/score.gpif", Text("<GPIF/>")), .. Enumerable.Range(0, 20).Select(i => ($"{i}", new byte[5_000_000]))]) },
            { "GPX claiming 2 GB", "walk.gpx", [.. "BCFZ"u8, 0xFF, 0xFF, 0xFF, 0x7F, .. random] },
            { "a billion beats", "walk.alphatex", Text("3.3.4*1000000000") },
        };
    }

    [Theory]
    [MemberData(nameof(BadFiles), DisableDiscoveryEnumeration = true)]
    public async Task Bad_file_is_refused_with_a_reason(string what, string fileName, byte[] bytes)
    {
        using var client = await SignInAsync(("TabReadTimeoutSeconds", "5"));

        using var response = await UploadAsync(client, fileName, bytes);

        Assert.True(response.StatusCode == HttpStatusCode.UnprocessableEntity, $"{what}: {response.StatusCode}");
        var reason = await DetailAsync(response);
        Assert.Equal(what is "deeply nested XML" or "a billion beats", reason.Contains("too much time or memory"));
        Assert.Empty((await client.GetFromJsonAsync<TabReply[]>("/api/tabs", Cancel))!);
    }

    [Fact]
    public async Task AlphaTex_with_only_rests_is_a_tab()
    {
        using var client = await SignInAsync();

        using var response = await UploadAsync(client, "rests.alphatex", Encoding.UTF8.GetBytes("r.1"));

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
    }

    [Fact]
    public async Task Saving_alphaTex_without_music_keeps_the_current_content()
    {
        using var client = await SignInAsync();
        var tab = await AddTabAsync(client);

        using var response = await SaveContentAsync(client, tab.Id, "a.alphatex", "// just a comment"u8.ToArray());

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        Assert.Equal("The file has no music in it.", await DetailAsync(response));
        await AssertContentAsync(client, tab.Id, "", "gp5", TwoBarWalk.As("gp5"));
    }

    [Fact]
    public async Task Ten_uploads_wait_unread_for_a_slow_one_and_the_next_is_told_to_come_back()
    {
        using var client = await SignInAsync();
        var slow = new SlowFile();
        var sending = SendAsync(client, slow);
        await slow.BeingRead.WaitAsync(TimeSpan.FromSeconds(30), Cancel);

        var endless = new EndlessFile();
        var others = Enumerable.Range(0, 10).Select(_ => UploadAsync(client, "walk.gp5", TwoBarWalk.As("gp5")))
            .Append(SendAsync(client, endless)).ToList();
        var first = await Task.WhenAny(others);
        others.Remove(first);
        using (var refused = await first)
        {
            Assert.Equal(HttpStatusCode.ServiceUnavailable, refused.StatusCode);
            Assert.NotNull(refused.Headers.RetryAfter);
            Assert.Contains("busy", await DetailAsync(refused));
        }

        // Only what fits in the server's own small buffer has been taken from the one that waits.
        Assert.InRange(endless.Sent, 0, 1_000_000);
        slow.Finish();

        using var sent = await sending;
        Assert.Equal(HttpStatusCode.Created, sent.StatusCode);
        foreach (var other in others)
        {
            using var response = await other;
            Assert.True(response.StatusCode is HttpStatusCode.Created or HttpStatusCode.RequestEntityTooLarge);
        }
    }

    [Fact]
    public async Task Ten_files_can_be_imported_one_after_another()
    {
        using var client = await SignInAsync();

        for (var i = 0; i < 10; i++)
        {
            await AddTabAsync(client);
        }

        Assert.Equal(10, (await client.GetFromJsonAsync<TabReply[]>("/api/tabs", Cancel))!.Length);
    }

    [Fact]
    public async Task Upload_that_arrives_too_slowly_is_stopped_and_the_next_one_works()
    {
        using var client = await SignInAsync(("UploadTimeoutSeconds", "2"));
        var slow = new SlowFile();
        try
        {
            using var response = await SendAsync(client, slow).WaitAsync(TimeSpan.FromSeconds(30), Cancel);

            Assert.Equal(HttpStatusCode.RequestTimeout, response.StatusCode);
            Assert.Contains("too long", await DetailAsync(response));
            await AddTabAsync(client);
        }
        finally
        {
            slow.Finish();
        }
    }

    [Fact]
    public async Task Upload_that_stalls_is_told_it_took_too_long_by_the_real_server()
    {
        var (address, cookie) = await SignInOnKestrelAsync();

        // HttpClient hands over no answer until it has sent the whole body, which never happens here.
        using var connection = new TcpClient();
        await connection.ConnectAsync(address.Host, address.Port, Cancel);
        await using var stream = new SslStream(connection.GetStream(), false, (_, _, _, _) => true);
        await stream.AuthenticateAsClientAsync(address.Host);
        await stream.WriteAsync(Encoding.ASCII.GetBytes(
            $"POST /api/tabs HTTP/1.1\r\nHost: {address.Authority}\r\nCookie: {cookie}\r\nX-Riffbook: 1\r\n"
            + "Content-Type: multipart/form-data; boundary=x\r\nContent-Length: 1000\r\n\r\n"
            + "--x\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a.gp5\"\r\n\r\n"), Cancel);

        using var reader = new StreamReader(stream);
        var answer = await reader.ReadToEndAsync(Cancel).WaitAsync(TimeSpan.FromSeconds(30), Cancel);

        Assert.StartsWith("HTTP/1.1 408 ", answer);
        Assert.Contains("The upload took too long to arrive.", answer);
    }

    [Fact]
    public async Task Overlong_boundary_is_refused()
    {
        using var client = await SignInAsync();
        using var content = new ByteArrayContent([1]);
        content.Headers.TryAddWithoutValidation("Content-Type", $"multipart/form-data; boundary={new string('x', 4096)}");

        using var response = await client.PostAsync("/api/tabs", content, Cancel);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Reading_stops_at_the_time_limit()
    {
        using var client = await SignInAsync(("TabReadTimeoutSeconds", "0.001"));

        using var response = await UploadAsync(client, "walk.gp5", TwoBarWalk.As("gp5"));

        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        Assert.Contains("too much time", await DetailAsync(response));
    }

    [Theory]
    [InlineData(TenMegabytes, HttpStatusCode.Created)]
    [InlineData(TenMegabytes + 1, HttpStatusCode.RequestEntityTooLarge)]
    [InlineData(TenMegabytes + 1_000_000, HttpStatusCode.RequestEntityTooLarge)]
    public async Task File_can_be_ten_megabytes_and_no_more(int size, HttpStatusCode expected)
    {
        using var client = await SignInAsync();
        var bytes = new byte[size];
        TwoBarWalk.As("gp5").CopyTo(bytes, 0);

        using var response = await UploadAsync(client, "walk.gp5", bytes);

        Assert.Equal(expected, response.StatusCode);
    }

    [Theory]
    [InlineData("POST")]
    [InlineData("PUT")]
    public async Task Endless_upload_is_refused_soon_after_ten_megabytes(string method)
    {
        using var client = await SignInAsync();
        var tab = await AddTabAsync(client);
        var endless = new EndlessFile();
        using var request = new HttpRequestMessage(
            new HttpMethod(method), method == "POST" ? "/api/tabs" : $"/api/tabs/{tab.Id}/content") { Content = endless };

        using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, Cancel);

        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, response.StatusCode);
        Assert.InRange(endless.Sent, TenMegabytes, TenMegabytes + 2_000_000);
    }

    [Theory]
    [InlineData("application/json", "{}")]
    [InlineData("multipart/form-data", "")]
    [InlineData("multipart/form-data; boundary=x", "")]
    [InlineData("multipart/form-data; boundary=x", "--x\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a.gp5\"\r\n\r\ncut off")]
    [InlineData("multipart/form-data; boundary=x", "--x\r\nContent-Disposition: form-data; name=\"note\"\r\n\r\nhello\r\n--x--\r\n")]
    public async Task Request_without_one_whole_file_is_refused(string contentType, string body)
    {
        using var client = await SignInAsync();
        using var content = new ByteArrayContent(Encoding.UTF8.GetBytes(body));
        content.Headers.ContentType = MediaTypeHeaderValue.Parse(contentType);

        using var response = await client.PostAsync("/api/tabs", content, Cancel);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    private static async Task<HttpResponseMessage> SendAsync(HttpClient client, HttpContent content)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/tabs") { Content = content };
        return await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, Cancel);
    }

    private static List<string> EntryNames(byte[] file)
    {
        using var zip = new ZipArchive(new MemoryStream(file));
        return [.. zip.Entries.Select(entry => entry.FullName)];
    }

    private static byte[] ReadEntry(ZipArchiveEntry entry)
    {
        using var copy = new MemoryStream();
        using var stream = entry.Open();
        stream.CopyTo(copy);
        return copy.ToArray();
    }

    /// <summary>Entities that each repeat the one before ten times.</summary>
    private static string EntityBomb()
    {
        var xml = new StringBuilder("<!DOCTYPE score-partwise [<!ENTITY e0 \"boom\">");
        for (var i = 1; i < 12; i++)
        {
            xml.Append($"<!ENTITY e{i} \"{string.Concat(Enumerable.Repeat($"&e{i - 1};", 10))}\">");
        }

        return xml.Append("]><score-partwise><work><work-title>&e11;</work-title></work></score-partwise>").ToString();
    }

    /// <summary>A multipart file with no stated length that never ends.</summary>
    private sealed class EndlessFile : HttpContent
    {
        public EndlessFile() => Headers.ContentType = MediaTypeHeaderValue.Parse("multipart/form-data; boundary=x");

        public long Sent { get; private set; }

        protected override async Task SerializeToStreamAsync(Stream stream, TransportContext? context)
        {
            await stream.WriteAsync("--x\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a.gp5\"\r\n\r\n"u8.ToArray());
            var chunk = new byte[65536];
            while (Sent < 100_000_000)
            {
                await stream.WriteAsync(chunk);
                Sent += chunk.Length;
            }
        }

        protected override bool TryComputeLength(out long length)
        {
            length = 0;
            return false;
        }
    }

    /// <summary>A whole GP5 file, padded to two megabytes, whose end is held back until Finish.</summary>
    private sealed class SlowFile : HttpContent
    {
        private readonly TaskCompletionSource beingRead = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private readonly TaskCompletionSource finish = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public SlowFile() => Headers.ContentType = MediaTypeHeaderValue.Parse("multipart/form-data; boundary=x");

        /// <summary>Ends once the server has taken more than it buffers for a request nobody reads.</summary>
        public Task BeingRead => beingRead.Task;

        public void Finish() => finish.TrySetResult();

        protected override async Task SerializeToStreamAsync(Stream stream, TransportContext? context)
        {
            await stream.WriteAsync("--x\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a.gp5\"\r\n\r\n"u8.ToArray());
            await stream.WriteAsync(TwoBarWalk.As("gp5"));
            for (var i = 0; i < 32; i++)
            {
                await stream.WriteAsync(new byte[65536]);
            }

            beingRead.TrySetResult();
            await finish.Task;
            await stream.WriteAsync("\r\n--x--\r\n"u8.ToArray());
        }

        protected override bool TryComputeLength(out long length)
        {
            length = 0;
            return false;
        }
    }
}
