using System.Reflection;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.EntityFrameworkCore.Migrations.Internal;
using Microsoft.Extensions.DependencyInjection;
using Riffbook.Api.Data;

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
    public async Task Copies_starting_at_once_with_several_migrations_all_come_up()
    {
        await using var database = new PostgresDatabase();
        await database.CreateEmptyAsync();

        await Task.WhenAll(Enumerable.Range(0, 2).Select(_ => Task.Run(
            () => StartAsync(database, migrate: true, options => options.ReplaceService<IMigrationsAssembly, SeveralMigrations>()), Cancel)));

        await using var db = database.CreateContext();
        Assert.Equal(
            [.. db.Database.GetMigrations(), SlowMigration.Id, LastMigration.Id],
            await db.Database.GetAppliedMigrationsAsync(Cancel));
    }

    [Fact]
    public async Task A_failed_update_does_not_keep_the_next_copy_waiting()
    {
        await using var database = new PostgresDatabase();
        await database.CreateEmptyAsync();
        await using var db = database.CreateContext();
        await db.Database.ExecuteSqlAsync($"""CREATE TABLE "User" ()""", Cancel);

        // Pooled, as in production, where a closed connection can otherwise stay open and keep its locks.
        await Assert.ThrowsAnyAsync<Exception>(() => StartAsync(
            database, migrate: true, options => options.UseNpgsql(database.ConnectionString + ";Pooling=true")));
        await db.Database.ExecuteSqlAsync($"""DROP TABLE "User" """, Cancel);

        await Task.Run(() => StartAsync(database, migrate: true), Cancel).WaitAsync(TimeSpan.FromSeconds(30), Cancel);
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

    private static async Task StartAsync(
        PostgresDatabase database, bool migrate, Action<DbContextOptionsBuilder>? configure = null)
    {
        await using var app = new WebApplicationFactory<Program>().WithWebHostBuilder(host =>
        {
            host.UseSetting("ConnectionStrings:Riffbook", database.ConnectionString);
            host.UseSetting("MigrateOnStart", migrate.ToString());
            if (configure is not null)
            {
                host.ConfigureServices(services => services.ConfigureDbContext<RiffbookDbContext>(configure));
            }
        });
        using var client = app.CreateClient();
        using var health = await client.GetAsync("/health", Cancel);
        health.EnsureSuccessStatusCode();
    }

    /// <summary>The app's migrations and two more, the first slow enough for the other copy to arrive meanwhile.</summary>
#pragma warning disable EF1001 // EF Core has no public way to add a migration from another assembly.
    private sealed class SeveralMigrations(
        ICurrentDbContext context, IDbContextOptions options, IMigrationsIdGenerator ids,
        IDiagnosticsLogger<DbLoggerCategory.Migrations> logger)
        : MigrationsAssembly(context, options, ids, logger)
    {
        public override IReadOnlyDictionary<string, TypeInfo> Migrations =>
            new SortedDictionary<string, TypeInfo>(base.Migrations.ToDictionary())
            {
                [SlowMigration.Id] = typeof(SlowMigration).GetTypeInfo(),
                [LastMigration.Id] = typeof(LastMigration).GetTypeInfo(),
            };
    }
#pragma warning restore EF1001

    [Migration(Id)]
    private sealed class SlowMigration : Migration
    {
        public const string Id = "99990101000000_Slow";

        protected override void Up(MigrationBuilder migration) =>
            migration.Sql("""CREATE TABLE "Slow" (); SELECT pg_sleep(2);""");
    }

    [Migration(Id)]
    private sealed class LastMigration : Migration
    {
        public const string Id = "99990101000001_Last";

        protected override void Up(MigrationBuilder migration) => migration.Sql("""CREATE TABLE "Last" ()""");
    }
}
