using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Riffbook.Api.Auth;
using Riffbook.Api.Data;
using Riffbook.Api.Library;

// Any fixed number works, as long as every copy uses the same one.
const long MigrationLock = 7_110_001;

// The API starts itself again with these arguments to read one uploaded file; see TabReader.
if (args is [TabReader.Command, var fileName])
{
    return TabFile.ReadFromStandardInput(fileName);
}

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddDbContext<RiffbookDbContext>((services, options) =>
    options.UseNpgsql(services.GetRequiredService<IConfiguration>().GetConnectionString("Riffbook")));

// The fixed name keeps protected data readable if the app later runs from a different path.
builder.Services.AddDataProtection()
    .SetApplicationName("Riffbook")
    .PersistKeysToDbContext<RiffbookDbContext>();

builder.AddSignIn();
builder.AddLibrary();

var app = builder.Build();

app.UsePublicHost();
app.UseRiffbookHeaderRule();
app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();

app.MapGet("/health", () => Results.Ok(new { status = "ok" })).AllowAnonymous();
app.MapSignIn();
app.MapLibrary();

// Off by default, so the app can start without a database.
if (app.Configuration.GetValue<bool>("MigrateOnStart"))
{
    await using var scope = app.Services.CreateAsyncScope();
    var database = scope.ServiceProvider.GetRequiredService<RiffbookDbContext>().Database;

    // Of two copies starting at once, the second waits here until the first has applied every migration.
    // EF Core's own lock ends with each migration, so it does not keep them apart. Without pooling, the end
    // of the scope closes the connection, and Postgres then drops the lock even if a migration failed.
    database.SetConnectionString(new NpgsqlConnectionStringBuilder(database.GetConnectionString()) { Pooling = false }.ConnectionString);
    await database.OpenConnectionAsync();
    database.SetCommandTimeout(0); // The wait lasts as long as the other copy's update.
    await database.ExecuteSqlAsync($"SELECT pg_advisory_lock({MigrationLock})");
    database.SetCommandTimeout(null);
    await database.MigrateAsync();
}

await app.RunAsync();
return 0;

public partial class Program;
