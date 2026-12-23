using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Riffbook.Api.Data;

namespace Riffbook.Api.Tests;

public class DatabaseTests(PostgresDatabase database) : IClassFixture<PostgresDatabase>
{
    private static readonly DateTime Now = new(2026, 12, 23, 12, 0, 0, DateTimeKind.Utc);
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Migrations_build_every_table_and_match_the_model()
    {
        await using var db = database.CreateContext();

        Assert.False(db.Database.HasPendingModelChanges());
        Assert.Empty(await db.Database.GetPendingMigrationsAsync(Cancel));

        var tables = await db.Database
            .SqlQuery<string>($"SELECT table_name AS \"Value\" FROM information_schema.tables WHERE table_schema = 'public'")
            .ToListAsync(Cancel);
        Assert.Equal(
            ["AllowedUser", "DataProtectionKey", "ShareLink", "SyncMap", "Tab", "TabContent", "User", "__EFMigrationsHistory"],
            tables.Order(StringComparer.Ordinal));
    }

    [Fact]
    public async Task Tab_with_content_and_sync_points_round_trips()
    {
        var tab = await AddTabAsync();
        byte[] bytes = [1, 2, 3];
        await using (var db = database.CreateContext())
        {
            db.Add(Content(tab.Id, TabContentKind.Original, bytes));
            db.Add(new SyncMap { TabId = tab.Id, RecordingKey = "take-1", PointsJson = """[{"bar": 1, "ms": 250}]""", UpdatedAtUtc = Now });
            await db.SaveChangesAsync(Cancel);
        }

        await using var read = database.CreateContext();
        var savedTab = await read.Tabs.SingleAsync(t => t.Id == tab.Id, Cancel);
        var savedContent = await read.TabContents.SingleAsync(c => c.TabId == tab.Id, Cancel);
        var savedSync = await read.SyncMaps.SingleAsync(s => s.TabId == tab.Id, Cancel);

        Assert.Equal(TabFormat.MusicXml, savedTab.SourceFormat);
        Assert.Equal(Now, savedTab.CreatedAtUtc);
        Assert.Equal(DateTimeKind.Utc, savedTab.CreatedAtUtc.Kind);
        Assert.Null(savedTab.LastPlayedAtUtc);
        Assert.Equal(TabContentKind.Original, savedContent.Kind);
        Assert.Equal(bytes, savedContent.Bytes);
        Assert.Equal(SHA256.HashData(bytes), savedContent.Sha256);
        Assert.Equal("""[{"ms": 250, "bar": 1}]""", savedSync.PointsJson);

        var storedFormat = await read.Database
            .SqlQuery<string>($"SELECT \"SourceFormat\" AS \"Value\" FROM \"Tab\" WHERE \"Id\" = {tab.Id}")
            .SingleAsync(Cancel);
        Assert.Equal("musicxml", storedFormat);
    }

    [Fact]
    public async Task Tab_has_one_content_row_per_kind()
    {
        var tab = await AddTabAsync();
        await SaveAsync(Content(tab.Id, TabContentKind.Original, [1]));
        await SaveAsync(Content(tab.Id, TabContentKind.Current, [2]));

        await AssertViolatesAsync("IX_TabContent_TabId_Kind", Content(tab.Id, TabContentKind.Current, [3]));
    }

    [Fact]
    public async Task Tab_has_one_active_share_link()
    {
        var tab = await AddTabAsync();
        await SaveAsync(Link(tab.Id, revokedAtUtc: Now));
        await SaveAsync(Link(tab.Id, revokedAtUtc: Now));
        await SaveAsync(Link(tab.Id));

        await AssertViolatesAsync("IX_ShareLink_TabId", Link(tab.Id));
    }

    [Fact]
    public async Task Deleting_a_tab_removes_its_rows_but_keeps_converted_copies()
    {
        var original = await AddTabAsync();
        var copy = await AddTabAsync(derivedFromTabId: original.Id);
        await SaveAsync(Content(original.Id, TabContentKind.Original, [1]));
        await SaveAsync(Link(original.Id));

        await using var db = database.CreateContext();
        await db.Tabs.Where(t => t.Id == original.Id).ExecuteDeleteAsync(Cancel);

        Assert.False(await db.TabContents.AnyAsync(c => c.TabId == original.Id, Cancel));
        Assert.False(await db.ShareLinks.AnyAsync(l => l.TabId == original.Id, Cancel));
        Assert.Null((await db.Tabs.SingleAsync(t => t.Id == copy.Id, Cancel)).DerivedFromTabId);
    }

    [Fact]
    public async Task Allowed_user_can_be_added_in_sql_with_only_an_email()
    {
        await using var db = database.CreateContext();

        await db.Database.ExecuteSqlAsync($"INSERT INTO \"AllowedUser\" (\"Email\") VALUES ('friend@example.com')", Cancel);

        var allowed = await db.AllowedUsers.SingleAsync(a => a.Email == "friend@example.com", Cancel);
        Assert.NotEqual(Guid.Empty, allowed.Id);
        Assert.NotEqual(default, allowed.AddedAtUtc);
        await AssertViolatesAsync("IX_AllowedUser_Email", new AllowedUser { Email = "friend@example.com" });
    }

    private async Task<Tab> AddTabAsync(Guid? derivedFromTabId = null)
    {
        var owner = new User { GoogleSubject = Guid.NewGuid().ToString(), Email = "owner@example.com", CreatedAtUtc = Now };
        await SaveAsync(owner);
        var tab = new Tab
        {
            OwnerId = owner.Id,
            Title = "Test tune",
            Instruments = "Guitar",
            Tunings = "Standard",
            SourceFormat = TabFormat.MusicXml,
            DerivedFromTabId = derivedFromTabId,
            CreatedAtUtc = Now,
            UpdatedAtUtc = Now,
        };
        await SaveAsync(tab);
        return tab;
    }

    private static TabContent Content(Guid tabId, TabContentKind kind, byte[] bytes) =>
        new() { TabId = tabId, Kind = kind, Format = TabFormat.Gp5, Bytes = bytes, Sha256 = SHA256.HashData(bytes) };

    private static ShareLink Link(Guid tabId, DateTime? revokedAtUtc = null) =>
        new() { TabId = tabId, Token = Guid.NewGuid().ToString("N"), CreatedAtUtc = Now, RevokedAtUtc = revokedAtUtc };

    private async Task SaveAsync(object entity)
    {
        await using var db = database.CreateContext();
        db.Add(entity);
        await db.SaveChangesAsync(Cancel);
    }

    private async Task AssertViolatesAsync(string index, object entity)
    {
        var error = await Assert.ThrowsAsync<DbUpdateException>(() => SaveAsync(entity));
        var postgres = Assert.IsType<PostgresException>(error.InnerException);
        Assert.Equal(PostgresErrorCodes.UniqueViolation, postgres.SqlState);
        Assert.Equal(index, postgres.ConstraintName);
    }
}
