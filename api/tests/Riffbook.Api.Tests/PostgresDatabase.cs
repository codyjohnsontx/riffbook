using Microsoft.EntityFrameworkCore;
using Npgsql;
using Riffbook.Api.Data;

namespace Riffbook.Api.Tests;

/// <summary>
/// Creates an empty database with a unique name on the server named by PGHOST, applies the
/// migrations and drops it afterwards. Tests fail, never skip, when no server is configured.
/// </summary>
public sealed class PostgresDatabase : IAsyncLifetime
{
    private readonly string name = $"riffbook_test_{Guid.NewGuid():N}";

    public string ConnectionString => BuildConnectionString(name);

    public RiffbookDbContext CreateContext() =>
        new(new DbContextOptionsBuilder<RiffbookDbContext>().UseNpgsql(ConnectionString).Options);

    public async ValueTask InitializeAsync()
    {
        await CreateEmptyAsync();
        await using var db = CreateContext();
        await db.Database.MigrateAsync();
    }

    public Task CreateEmptyAsync() => ExecuteOnServerAsync($"CREATE DATABASE {name}");

    public async ValueTask DisposeAsync() =>
        await ExecuteOnServerAsync($"DROP DATABASE IF EXISTS {name} WITH (FORCE)");

    private static async Task ExecuteOnServerAsync(string sql)
    {
        await using var connection = new NpgsqlConnection(BuildConnectionString("postgres"));
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        await command.ExecuteNonQueryAsync();
    }

    private static string BuildConnectionString(string database) =>
        new NpgsqlConnectionStringBuilder
        {
            Host = Environment.GetEnvironmentVariable("PGHOST")
                ?? throw new InvalidOperationException(
                    "The integration tests need a Postgres server. Set PGHOST, PGPORT, PGUSER and PGPASSWORD; see README.md."),
            Port = int.Parse(Environment.GetEnvironmentVariable("PGPORT") ?? "5432"),
            Username = Environment.GetEnvironmentVariable("PGUSER") ?? "postgres",
            Password = Environment.GetEnvironmentVariable("PGPASSWORD"),
            Database = database,
            Pooling = false,
        }.ConnectionString;
}
