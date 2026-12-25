using System.Buffers.Text;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Riffbook.Api.Data;
using Riffbook.Api.Library;
using Riffbook.Api.Tests.Fixtures;

namespace Riffbook.Api.Tests;

/// <summary>Links that show one tab to anyone who has them.</summary>
public sealed class SharingTests(PostgresDatabase database) : LibraryTestBase(database), IClassFixture<PostgresDatabase>
{
    [Fact]
    public async Task Link_shows_the_title_and_the_content_without_a_session_and_nothing_else()
    {
        using var owner = await SignInAsync();
        using var upload = await UploadAsync(owner, "walk.gp", TwoBarWalk.Gp(new byte[1000]));
        var saved = await ReadAsync<SavedReply>(upload);
        Assert.True(saved.AudioRemoved);
        await using (var db = Database.CreateContext())
        {
            db.Add(new SyncMap
            {
                TabId = saved.Tab.Id,
                RecordingKey = "take-1",
                PointsJson = "[]",
                UpdatedAtUtc = DateTime.UtcNow,
            });
            await db.SaveChangesAsync(Cancel);
        }

        var token = await ShareAsync(owner, saved.Tab.Id);
        using var stranger = CreateClient();
        using var response = await stranger.GetAsync($"/api/shared/{token}", Cancel);

        Assert.Equal(16, Base64Url.DecodeFromChars(token).Length);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("no-store", response.Headers.CacheControl?.ToString());
        var shared = await ReadAsync<JsonElement>(response);
        Assert.Equal(["title", "format", "content"], shared.EnumerateObject().Select(field => field.Name));
        Assert.Equal("Two Bar Walk", shared.GetProperty("title").GetString());
        Assert.Equal("gp", shared.GetProperty("format").GetString());

        // The owner's copy, from which the embedded audio was removed.
        var stored = await GetContentAsync(owner, saved.Tab.Id, "");
        Assert.Equal(stored.Bytes, shared.GetProperty("content").GetBytesFromBase64());
    }

    [Fact]
    public async Task Link_follows_later_edits()
    {
        using var owner = await SignInAsync();
        var tab = await AddTabAsync(owner);
        var token = await ShareAsync(owner, tab.Id);
        Assert.Equal(("Two Bar Walk", "gp5"), await TitleAndFormatAsync(token));

        var edit = Encoding.UTF8.GetBytes("3.1.4");
        using var save = await SaveContentAsync(owner, tab.Id, "edit.alphatex", edit);
        await RenameAsync(owner, tab.Id, new { title = "Evening Walk" });

        using var response = await GetSharedAsync(token);
        var shared = await ReadAsync<SharedTabReply>(response);
        Assert.Equal(("Evening Walk", "alphatex"), (shared.Title, shared.Format));
        Assert.Equal(edit, shared.Content);
    }

    [Fact]
    public async Task Tab_keeps_one_link_until_it_is_revoked_and_then_gets_a_new_one()
    {
        using var owner = await SignInAsync();
        var tab = await AddTabAsync(owner);

        var first = await ShareAsync(owner, tab.Id);
        Assert.Equal(first, await ShareAsync(owner, tab.Id));

        await StopSharingAsync(owner, tab.Id);
        await AssertNoLongerWorksAsync(first);
        await StopSharingAsync(owner, tab.Id);

        var second = await ShareAsync(owner, tab.Id);
        Assert.NotEqual(first, second);
        await AssertNoLongerWorksAsync(first);
        Assert.Equal(("Two Bar Walk", "gp5"), await TitleAndFormatAsync(second));
    }

    [Fact]
    public async Task Unknown_malformed_and_revoked_tokens_get_the_same_answer()
    {
        using var owner = await SignInAsync();
        var tab = await AddTabAsync(owner);
        var revoked = await ShareAsync(owner, tab.Id);
        await StopSharingAsync(owner, tab.Id);
        var active = await ShareAsync(owner, tab.Id);

        string[] tokens =
        [
            revoked, new('A', 22), "x", $"{active}==", $"{active}%20", active[..21],
            "%2e%2e%2fhealth", "%27%20OR%201=1", "%F0%9F%8E%B8", new('A', 4000), tab.Id.ToString(),
        ];
        foreach (var token in tokens)
        {
            await AssertNoLongerWorksAsync(token);
        }
    }

    [Fact]
    public async Task Another_person_cannot_make_see_or_revoke_a_link()
    {
        using var owner = await SignInAsync();
        var shared = await AddTabAsync(owner);
        var notShared = await AddTabAsync(owner);
        var token = await ShareAsync(owner, shared.Id);
        using var other = await SignInAsync();

        foreach (var tab in new[] { shared, notShared })
        {
            using var make = await other.PostAsync($"/api/tabs/{tab.Id}/share", null, Cancel);
            using var revoke = await other.DeleteAsync($"/api/tabs/{tab.Id}/share", Cancel);
            Assert.Equal(HttpStatusCode.NotFound, make.StatusCode);
            Assert.DoesNotContain(token, await make.Content.ReadAsStringAsync(Cancel));
            Assert.Equal(HttpStatusCode.NotFound, revoke.StatusCode);
        }

        Assert.Equal(token, await ShareAsync(owner, shared.Id));
        Assert.Equal(("Two Bar Walk", "gp5"), await TitleAndFormatAsync(token));
        await using var db = Database.CreateContext();
        Assert.False(await db.ShareLinks.AnyAsync(link => link.TabId == notShared.Id, Cancel));
    }

    [Fact]
    public async Task Deleting_the_tab_ends_its_link()
    {
        using var owner = await SignInAsync();
        var tab = await AddTabAsync(owner);
        var token = await ShareAsync(owner, tab.Id);

        using var deleted = await owner.DeleteAsync($"/api/tabs/{tab.Id}", Cancel);

        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
        await AssertNoLongerWorksAsync(token);
    }

    [Fact]
    public async Task Requests_at_the_same_time_make_one_link()
    {
        using var owner = await SignInAsync();
        var tab = await AddTabAsync(owner);

        var tokens = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => ShareAsync(owner, tab.Id)));

        Assert.Single(tokens.Distinct());
        await using var db = Database.CreateContext();
        Assert.Equal(tokens[0], (await db.ShareLinks.SingleAsync(link => link.TabId == tab.Id, Cancel)).Token);
    }

    [Fact]
    public async Task Sharing_a_tab_while_it_is_deleted_answers_with_a_link_or_no_such_tab()
    {
        using var owner = await SignInAsync();
        for (var round = 0; round < 10; round++)
        {
            var url = $"/api/tabs/{(await AddTabAsync(owner)).Id}";
            var before = Enumerable.Range(0, 5).Select(_ => owner.PostAsync($"{url}/share", null, Cancel)).ToArray();
            var delete = owner.DeleteAsync(url, Cancel);
            var after = Enumerable.Range(0, 5).Select(_ => owner.PostAsync($"{url}/share", null, Cancel)).ToArray();

            Assert.All(
                await Task.WhenAll([.. before, .. after]),
                share => Assert.Contains(share.StatusCode, new[] { HttpStatusCode.OK, HttpStatusCode.NotFound }));
            Assert.Equal(HttpStatusCode.NoContent, (await delete).StatusCode);
        }
    }

    private static async Task<string> ShareAsync(HttpClient client, Guid id)
    {
        using var response = await client.PostAsync($"/api/tabs/{id}/share", null, Cancel);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await ReadAsync<ShareReply>(response)).Token;
    }

    private static async Task StopSharingAsync(HttpClient client, Guid id)
    {
        using var response = await client.DeleteAsync($"/api/tabs/{id}/share", Cancel);
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
    }

    private async Task<HttpResponseMessage> GetSharedAsync(string token)
    {
        using var stranger = CreateClient();
        return await stranger.GetAsync($"/api/shared/{token}", Cancel);
    }

    private async Task<(string Title, string Format)> TitleAndFormatAsync(string token)
    {
        using var response = await GetSharedAsync(token);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var shared = await ReadAsync<SharedTabReply>(response);
        return (shared.Title, shared.Format);
    }

    private async Task AssertNoLongerWorksAsync(string token)
    {
        using var response = await GetSharedAsync(token);
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.Equal("no-store", response.Headers.CacheControl?.ToString());
        Assert.Equal("This link no longer works.", await DetailAsync(response));
    }
}
