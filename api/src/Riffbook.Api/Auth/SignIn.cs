using System.Security.Claims;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.Google;
using Microsoft.AspNetCore.Authorization;
using Microsoft.EntityFrameworkCore;
using Riffbook.Api.Data;

namespace Riffbook.Api.Auth;

public static class SignIn
{
    private const string EmailVerifiedClaim = "email_verified";
    private const string AllowedUserClaim = "allowed_user";

    public static void AddSignIn(this WebApplicationBuilder builder)
    {
        var authentication = builder.Services
            .AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
            .AddCookie(options =>
            {
                options.Cookie.Name = "Riffbook";
                options.Cookie.HttpOnly = true;
                options.Cookie.SecurePolicy = CookieSecurePolicy.Always;
                options.Cookie.SameSite = SameSiteMode.Lax;

                // The API answers with status codes; the front end decides where to go.
                options.Events.OnRedirectToLogin = context => Answer(context, StatusCodes.Status401Unauthorized);
                options.Events.OnRedirectToAccessDenied = context => Answer(context, StatusCodes.Status403Forbidden);
                options.Events.OnValidatePrincipal = EndSessionIfRemovedAsync;
            });

        // The Google handler throws on every request when it has no client, so it is only
        // added once both settings exist. Until then nobody can sign in.
        var clientId = builder.Configuration["Authentication:Google:ClientId"];
        var clientSecret = builder.Configuration["Authentication:Google:ClientSecret"];
        if (!string.IsNullOrWhiteSpace(clientId) && !string.IsNullOrWhiteSpace(clientSecret))
        {
            authentication.AddGoogle(options =>
            {
                options.ClientId = clientId;
                options.ClientSecret = clientSecret;
                options.CallbackPath = "/api/auth/signin-google";
                options.CorrelationCookie.SameSite = SameSiteMode.Lax;
                options.ClaimActions.MapJsonKey(EmailVerifiedClaim, "email_verified");
                options.Events.OnTicketReceived = FinishSignInAsync;

                // For example when the person cancels on Google's page. The handler logs the reason.
                options.Events.OnRemoteFailure = context =>
                {
                    context.Response.Redirect("/sign-in?error=failed");
                    context.HandleResponse();
                    return Task.CompletedTask;
                };
            });
        }

        // Every route needs a session unless it opts out.
        builder.Services.AddAuthorizationBuilder()
            .SetFallbackPolicy(new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build());
    }

    /// <summary>
    /// Gives a request its public address, which the callback URL sent to Google is built from.
    /// The Worker names the host the browser used, but anyone can call the API directly and send
    /// the same header. So only the one configured host is accepted, always with https, and no
    /// standard X-Forwarded header is read.
    /// </summary>
    public static void UsePublicHost(this WebApplication app)
    {
        var publicHost = app.Configuration["PublicHost"]?.Trim();
        if (string.IsNullOrEmpty(publicHost))
        {
            return;
        }

        app.Use((context, next) =>
        {
            if (string.Equals(context.Request.Headers["X-Riffbook-Host"], publicHost, StringComparison.OrdinalIgnoreCase))
            {
                context.Request.Scheme = Uri.UriSchemeHttps;
                context.Request.Host = new HostString(publicHost);
            }

            return next(context);
        });
    }

    /// <summary>
    /// Refuses state-changing requests without the X-Riffbook header. Another site cannot
    /// send it: a custom header needs a CORS preflight, and the API allows no other origin.
    /// </summary>
    public static void UseRiffbookHeaderRule(this WebApplication app) =>
        app.Use((context, next) =>
        {
            var method = context.Request.Method;
            var readOnly = HttpMethods.IsGet(method) || HttpMethods.IsHead(method)
                || HttpMethods.IsOptions(method) || HttpMethods.IsTrace(method);

            return readOnly || context.Request.Headers.ContainsKey("X-Riffbook")
                ? next(context)
                : Results.Problem("The X-Riffbook header is required.", statusCode: StatusCodes.Status400BadRequest)
                    .ExecuteAsync(context);
        });

    public static void MapSignIn(this WebApplication app)
    {
        app.MapGet("/api/auth/login", async (IAuthenticationSchemeProvider schemes) =>
            await schemes.GetSchemeAsync(GoogleDefaults.AuthenticationScheme) is null
                ? Results.Problem("Google sign-in is not configured.", statusCode: StatusCodes.Status503ServiceUnavailable)
                : Results.Challenge(
                    new AuthenticationProperties { RedirectUri = "/", IsPersistent = true },
                    [GoogleDefaults.AuthenticationScheme]))
            .AllowAnonymous();

        app.MapPost("/api/auth/logout", async (HttpContext context) =>
        {
            await context.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
            return Results.NoContent();
        });

        app.MapGet("/api/me", (ClaimsPrincipal user) => Results.Ok(new { email = user.FindFirstValue(ClaimTypes.Email) }));
    }

    private static Task Answer(RedirectContext<CookieAuthenticationOptions> context, int statusCode)
    {
        context.Response.StatusCode = statusCode;
        return Task.CompletedTask;
    }

    /// <summary>Runs after Google has confirmed who the person is, before the session cookie is issued.</summary>
    private static async Task FinishSignInAsync(TicketReceivedContext context)
    {
        var services = context.HttpContext.RequestServices;
        var db = services.GetRequiredService<RiffbookDbContext>();
        var configuration = services.GetRequiredService<IConfiguration>();
        var cancel = context.HttpContext.RequestAborted;

        var google = context.Principal!;
        var subject = google.FindFirstValue(ClaimTypes.NameIdentifier);
        var email = google.FindFirstValue(ClaimTypes.Email);

        // Seeded here and not at startup, so the app can start without a database.
        var ownerEmail = configuration["OwnerEmail"]?.Trim().ToLowerInvariant();
        if (!IsOpen(configuration) && !string.IsNullOrEmpty(ownerEmail))
        {
            await db.Database.ExecuteSqlAsync(
                $"""INSERT INTO "AllowedUser" ("Email") VALUES ({ownerEmail}) ON CONFLICT DO NOTHING""", cancel);
        }

        var allowedId = await AllowedIds(db, google).Order().Select(id => (Guid?)id).FirstOrDefaultAsync(cancel);
        if (string.IsNullOrEmpty(subject) || string.IsNullOrEmpty(email)
            || (allowedId is null && !IsOpen(configuration)))
        {
            context.Response.Redirect("/sign-in?error=not-allowed");
            context.HandleResponse();
            return;
        }

        // One statement, so two first sign-ins at the same moment still make one user.
        var ids = await db.Database.SqlQuery<Guid>(
            $"""
            INSERT INTO "User" ("Id", "GoogleSubject", "Email", "CreatedAtUtc")
            VALUES ({Guid.CreateVersion7()}, {subject}, {email}, {DateTime.UtcNow})
            ON CONFLICT ("GoogleSubject") DO UPDATE SET "Email" = excluded."Email"
            RETURNING "Id"
            """).ToListAsync(cancel);

        // The session holds Riffbook's own user id, not Google's claims.
        List<Claim> claims =
        [
            new(ClaimTypes.NameIdentifier, ids.Single().ToString()),
            new(ClaimTypes.Email, email),
            new(EmailVerifiedClaim, google.FindFirstValue(EmailVerifiedClaim) ?? "false"),
        ];
        if (allowedId is not null)
        {
            claims.Add(new(AllowedUserClaim, allowedId.Value.ToString()));
        }

        context.Principal = new ClaimsPrincipal(new ClaimsIdentity(claims, CookieAuthenticationDefaults.AuthenticationScheme));
    }

    /// <summary>
    /// Runs on every request that carries a session. With the allow list on, the session needs the row it
    /// was made with: someone removed and added again has a new row. If the database cannot be reached this
    /// throws, so the request fails but the person keeps the cookie.
    /// </summary>
    private static async Task EndSessionIfRemovedAsync(CookieValidatePrincipalContext context)
    {
        var http = context.HttpContext;
        var db = http.RequestServices.GetRequiredService<RiffbookDbContext>();
        var configuration = http.RequestServices.GetRequiredService<IConfiguration>();
        if (IsOpen(configuration))
        {
            return;
        }

        var person = context.Principal!;
        if (!Guid.TryParse(person.FindFirstValue(AllowedUserClaim), out var allowedId)
            || !await AllowedIds(db, person).ContainsAsync(allowedId, http.RequestAborted))
        {
            context.RejectPrincipal();
            await http.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
        }
    }

    // Read each time. Anything other than "Open" keeps the allow list on.
    private static bool IsOpen(IConfiguration configuration) =>
        string.Equals(configuration["SignUpMode"], "Open", StringComparison.OrdinalIgnoreCase);

    /// <summary>The allow list rows for the person's verified email. The list can hold it in more than one case.</summary>
    private static IQueryable<Guid> AllowedIds(RiffbookDbContext db, ClaimsPrincipal person)
    {
        var lowerEmail = person.FindFirstValue(ClaimTypes.Email)?.ToLowerInvariant();
        var verified = bool.TryParse(person.FindFirstValue(EmailVerifiedClaim), out var value) && value;
        return db.AllowedUsers
            .Where(allowed => verified && allowed.Email.ToLower() == lowerEmail)
            .Select(allowed => allowed.Id);
    }
}
