using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

namespace Riffbook.Api.Tests;

/// <summary>Each test needs a database without tables, so none is shared.</summary>
public class MigrateOnStartTests
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Copies_starting_at_once_on_an_empty_database_all_come_up()
    {
        await using var database = new PostgresDatabase();
        await database.CreateEmptyAsync();

        await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => Task.Run(() => StartAsync(database, migrate: true), Cancel)));

        await using var db = database.CreateContext();
        Assert.Empty(await db.Database.GetPendingMigrationsAsync(Cancel));
    }

    [Fact]
    public async Task Tables_are_left_alone_unless_asked()
    {
        await using var database = new PostgresDatabase();
        await database.CreateEmptyAsync();

        await StartAsync(database, migrate: false);

        await using var db = database.CreateContext();
        Assert.NotEmpty(await db.Database.GetPendingMigrationsAsync(Cancel));
    }

    private static async Task StartAsync(PostgresDatabase database, bool migrate)
    {
        await using var app = new WebApplicationFactory<Program>().WithWebHostBuilder(host =>
        {
            host.UseSetting("ConnectionStrings:Riffbook", database.ConnectionString);
            host.UseSetting("MigrateOnStart", migrate.ToString());
        });
        using var client = app.CreateClient();
        using var health = await client.GetAsync("/health", Cancel);
        health.EnsureSuccessStatusCode();
    }
}
