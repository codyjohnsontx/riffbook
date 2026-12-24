using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Riffbook.Api.Auth;
using Riffbook.Api.Data;
using Riffbook.Api.Library;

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
builder.Services.AddSingleton<TabReader>();

var app = builder.Build();

app.UsePublicHost();
app.UseRiffbookHeaderRule();
app.UseAuthentication();
app.UseAuthorization();

app.MapGet("/health", () => Results.Ok(new { status = "ok" })).AllowAnonymous();
app.MapSignIn();
app.MapLibrary();

// Off by default, so the app can start without a database. EF Core holds a lock in Postgres
// while it migrates, so of two copies starting at once the second waits for the first.
if (app.Configuration.GetValue<bool>("MigrateOnStart"))
{
    await using var scope = app.Services.CreateAsyncScope();
    await scope.ServiceProvider.GetRequiredService<RiffbookDbContext>().Database.MigrateAsync();
}

await app.RunAsync();
return 0;

public partial class Program;
