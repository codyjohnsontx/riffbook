using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Riffbook.Api.Data;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddDbContext<RiffbookDbContext>((services, options) =>
    options.UseNpgsql(services.GetRequiredService<IConfiguration>().GetConnectionString("Riffbook")));

// The fixed name keeps protected data readable if the app later runs from a different path.
builder.Services.AddDataProtection()
    .SetApplicationName("Riffbook")
    .PersistKeysToDbContext<RiffbookDbContext>();

var app = builder.Build();

app.MapGet("/health", () => Results.Ok(new { status = "ok" }));

app.Run();

public partial class Program;
