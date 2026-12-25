using System.Net;
using System.Net.Http.Json;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Riffbook.Api.Library;
using Riffbook.Api.Tests.Fixtures;

namespace Riffbook.Api.Tests;

/// <summary>The library's routes, and who may use them.</summary>
public sealed class LibraryTests(PostgresDatabase database) : LibraryTestBase(database), IClassFixture<PostgresDatabase>
{
    [Fact]
    public async Task List_shows_only_the_signed_in_persons_tabs_newest_first()
    {
        using var mine = await SignInAsync();
        var first = await AddTabAsync(mine);
        var second = await AddTabAsync(mine);
        using var theirs = await SignInAsync();
        await AddTabAsync(theirs);

        var listed = await mine.GetFromJsonAsync<TabReply[]>("/api/tabs", Cancel);

        Assert.Equal([second, first], listed!);
    }

    [Fact]
    public async Task Rename_changes_only_what_was_sent()
    {
        using var client = await SignInAsync();
        var tab = await AddTabAsync(client);

        var renamed = await RenameAsync(client, tab.Id, new { title = "  New\u0000name " });
        Assert.Equal(("New name", "Riffbook Tests"), (renamed.Title, renamed.Artist));
        Assert.True(renamed.UpdatedAtUtc > tab.UpdatedAtUtc);

        renamed = await RenameAsync(client, tab.Id, new { artist = "Someone" });
        Assert.Equal(("New name", "Someone"), (renamed.Title, renamed.Artist));

        renamed = await RenameAsync(client, tab.Id, new { artist = "" });
        Assert.Null(renamed.Artist);
        Assert.Equal(renamed, await GetTabAsync(client, tab.Id));
    }

    [Theory]
    [InlineData("""{"title":" "}""")]
    [InlineData("""{"title":"\u0000"}""")]
    [InlineData("""{"title":"\ud800"}""")]
    [InlineData("""{"title":5}""")]
    [InlineData("not json")]
    [InlineData("")]
    [InlineData(null)]
    public async Task Bad_rename_is_refused(string? json)
    {
        using var client = await SignInAsync();
        var tab = await AddTabAsync(client);
        using var body = new StringContent(
            json ?? $$"""{"artist":"{{new string('a', 201)}}"}""", Encoding.UTF8, "application/json");

        using var response = await client.PatchAsync($"/api/tabs/{tab.Id}", body, Cancel);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(tab, await GetTabAsync(client, tab.Id));
    }

    [Fact]
    public async Task Delete_removes_the_tab_and_its_content()
    {
        using var client = await SignInAsync();
        var tab = await AddTabAsync(client);

        using var deleted = await client.DeleteAsync($"/api/tabs/{tab.Id}", Cancel);
        using var again = await client.DeleteAsync($"/api/tabs/{tab.Id}", Cancel);

        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, again.StatusCode);
        await using var db = Database.CreateContext();
        Assert.False(await db.TabContents.AnyAsync(c => c.TabId == tab.Id, Cancel));
    }

    [Fact]
    public async Task Last_played_is_recorded_without_counting_as_an_edit()
    {
        using var client = await SignInAsync();
        var tab = await AddTabAsync(client);

        using var response = await client.PostAsync($"/api/tabs/{tab.Id}/last-played", null, Cancel);

        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        var played = await GetTabAsync(client, tab.Id);
        Assert.Equal(DateTime.UtcNow, played.LastPlayedAtUtc!.Value, TimeSpan.FromMinutes(5));
        Assert.Equal(tab, played with { LastPlayedAtUtc = null });
    }

    [Fact]
    public async Task Saving_content_writes_current_and_keeps_the_original_and_the_name()
    {
        using var client = await SignInAsync();
        var original = TwoBarWalk.As("gp5");
        var tab = await AddTabAsync(client);

        // Twice, because the second save replaces a Current row that already exists.
        foreach (var fret in new[] { 1, 2 })
        {
            var edit = Encoding.UTF8.GetBytes($"\\title \"Other\" \\tuning A4 E4 C4 G4 . {fret}.1.4");
            using var response = await SaveContentAsync(client, tab.Id, "edit.alphatex", edit);

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var saved = await ReadAsync<SavedReply>(response);
            Assert.False(saved.AudioRemoved);
            Assert.True(saved.Tab.UpdatedAtUtc > tab.UpdatedAtUtc);
            Assert.Equal(
                tab with { Instruments = "Ukulele", Tunings = "G C E A", UpdatedAtUtc = saved.Tab.UpdatedAtUtc },
                saved.Tab);
            await AssertContentAsync(client, tab.Id, "", "alphatex", edit);
            await AssertContentAsync(client, tab.Id, "?kind=current", "alphatex", edit);
            await AssertContentAsync(client, tab.Id, "?kind=original", "gp5", original);
        }

        using var broken = await SaveContentAsync(client, tab.Id, "edit.gp5", original[..500]);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, broken.StatusCode);
        Assert.Equal("alphatex", (await GetContentAsync(client, tab.Id, "")).Format);

        using var audio = await SaveContentAsync(client, tab.Id, "edit.gp", TwoBarWalk.Gp(new byte[1000]));
        Assert.True((await ReadAsync<SavedReply>(audio)).AudioRemoved);
    }

    [Fact]
    public async Task Saves_of_one_tab_at_the_same_time_all_succeed()
    {
        using var client = await SignInAsync();
        var tab = await AddTabAsync(client);

        var saves = await Task.WhenAll(Enumerable.Range(1, 4).Select(fret => SaveContentAsync(
            client, tab.Id, "edit.alphatex", Encoding.UTF8.GetBytes($"{fret}.1.4"))));

        Assert.All(saves, save => Assert.Equal(HttpStatusCode.OK, save.StatusCode));
        await using var db = Database.CreateContext();
        Assert.Equal(2, await db.TabContents.CountAsync(c => c.TabId == tab.Id, Cancel));
    }

    [Fact]
    public async Task Content_is_served_as_a_download_and_the_kind_is_checked()
    {
        using var client = await SignInAsync();
        var tab = await AddTabAsync(client);

        using var content = await client.GetAsync($"/api/tabs/{tab.Id}/content", Cancel);
        using var unknown = await client.GetAsync($"/api/tabs/{tab.Id}/content?kind=newest", Cancel);

        Assert.Equal("application/octet-stream", content.Content.Headers.ContentType?.ToString());
        Assert.Equal("attachment", content.Content.Headers.ContentDisposition?.ToString());
        Assert.Equal(["nosniff"], content.Headers.GetValues("X-Content-Type-Options"));
        Assert.Equal(HttpStatusCode.BadRequest, unknown.StatusCode);
    }

    public static TheoryData<string, string> Routes => new()
    {
        { "GET", "" },
        { "PATCH", "" },
        { "DELETE", "" },
        { "GET", "/content" },
        { "GET", "/content?kind=original" },
        { "PUT", "/content" },
        { "POST", "/last-played" },
        { "POST", "/share" },
        { "DELETE", "/share" },
    };

    [Theory]
    [MemberData(nameof(Routes))]
    public async Task Another_persons_tab_answers_the_same_as_one_that_does_not_exist(string method, string route)
    {
        using var owner = await SignInAsync();
        var tab = await AddTabAsync(owner);
        using var other = await SignInAsync();

        using var theirs = await other.SendAsync(Request(method, $"/api/tabs/{tab.Id}{route}"), Cancel);
        using var missing = await other.SendAsync(Request(method, $"/api/tabs/{Guid.NewGuid()}{route}"), Cancel);

        Assert.Equal(HttpStatusCode.NotFound, theirs.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        Assert.Equal(await DetailAsync(missing), await DetailAsync(theirs));
        Assert.Equal(tab, await GetTabAsync(owner, tab.Id));
        Assert.Equal(TwoBarWalk.As("gp5"), (await GetContentAsync(owner, tab.Id, "")).Bytes);
    }

    [Theory]
    [MemberData(nameof(Routes))]
    [InlineData("GET", null)]
    [InlineData("POST", null)]
    public async Task Every_route_needs_a_session_and_changes_need_the_header(string method, string? route)
    {
        using var client = await SignInAsync();
        var tab = await AddTabAsync(client);
        var url = route is null ? "/api/tabs" : $"/api/tabs/{tab.Id}{route}";

        using var stranger = CreateClient();
        stranger.DefaultRequestHeaders.Add("X-Riffbook", "1");
        using var signedOut = await stranger.SendAsync(Request(method, url), Cancel);
        Assert.Equal(HttpStatusCode.Unauthorized, signedOut.StatusCode);

        if (method != "GET")
        {
            client.DefaultRequestHeaders.Remove("X-Riffbook");
            using var withoutHeader = await client.SendAsync(Request(method, url), Cancel);
            Assert.Equal(HttpStatusCode.BadRequest, withoutHeader.StatusCode);
            Assert.Contains("X-Riffbook", await DetailAsync(withoutHeader));
            Assert.Equal([tab], (await client.GetFromJsonAsync<TabReply[]>("/api/tabs", Cancel))!);
        }
    }
}
