using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.HttpOverrides;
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

// The Worker in front of the API has no fixed address to list, so its host and scheme are
// accepted from any caller. They only decide the callback URL, which Google checks.
builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedHost | ForwardedHeaders.XForwardedProto;
    options.KnownIPNetworks.Clear();
    options.KnownProxies.Clear();
});

builder.AddSignIn();
builder.Services.AddSingleton<TabReader>();

var app = builder.Build();

app.UseForwardedHeaders();
app.UseRiffbookHeaderRule();
app.UseAuthentication();
app.UseAuthorization();

app.MapGet("/health", () => Results.Ok(new { status = "ok" })).AllowAnonymous();
app.MapSignIn();
app.MapLibrary();
app.MapSharing();

app.Run();
return 0;

public partial class Program;
