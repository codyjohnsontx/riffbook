using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Xml.Linq;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.DataProtection.KeyManagement;
using Microsoft.AspNetCore.DataProtection.Repositories;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.Extensions.Options;
using Riffbook.Api.Data;

namespace Riffbook.Api.Auth;

/// <summary>
/// The keys that protect the session cookie. They are kept in the database and encrypted with a
/// certificate that is not, so the database or a backup of it is not enough to make a session.
/// </summary>
public static class SessionKeys
{
    /// <summary>An RSA certificate and its private key as PEM text, in base64. README.md has the command.</summary>
    public const string CertificateSetting = "SessionKeyCertificate";

    /// <summary>Earlier certificates in the same form, separated by spaces. They only read keys, so they may have expired.</summary>
    public const string OldCertificatesSetting = "SessionKeyOldCertificates";

    public static void AddSessionKeys(this WebApplicationBuilder builder)
    {
        // The fixed name keeps protected data readable if the app later runs from a different path.
        var protection = builder.Services.AddDataProtection()
            .SetApplicationName("Riffbook")
            .PersistKeysToDbContext<RiffbookDbContext>();

        var setting = builder.Configuration[CertificateSetting];
        if (string.IsNullOrWhiteSpace(setting))
        {
            if (builder.Environment.IsDevelopment())
            {
                return;
            }

            throw new InvalidOperationException(
                $"{CertificateSetting} is not set. Outside development the API needs a certificate to encrypt its session keys; see README.md.");
        }

        var certificate = Read(CertificateSetting, setting);
        if (certificate.NotAfter <= DateTime.Now)
        {
            throw new InvalidOperationException(
                $"The certificate in {CertificateSetting} expired on {certificate.NotAfter:yyyy-MM-dd}. Replace it; see README.md.");
        }

        var oldCertificates = (builder.Configuration[OldCertificatesSetting] ?? "")
            .Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries)
            .Select(old => Read(OldCertificatesSetting, old));

        protection.ProtectKeysWithCertificate(certificate).UnprotectKeysWithAnyCertificate([.. oldCertificates]);
        builder.Services.PostConfigure<KeyManagementOptions>(options =>
            options.XmlRepository = new EncryptedKeysOnly(options.XmlRepository!));
    }

    /// <summary>
    /// Deletes keys stored without encryption, and stops the start-up if a key still in use needs a
    /// certificate the API was not given. Without that check everyone would silently be signed out.
    /// </summary>
    public static async Task UpdateSessionKeysAsync(this WebApplication app, DatabaseFacade database)
    {
        if (app.Services.GetRequiredService<IOptions<KeyManagementOptions>>().Value.XmlEncryptor is null)
        {
            return;
        }

        await database.ExecuteSqlAsync(
            $"""DELETE FROM "DataProtectionKey" WHERE "Xml" LIKE '<key %' AND "Xml" NOT LIKE '%<encryptedSecret %'""");

        foreach (var key in app.Services.GetRequiredService<IKeyManager>().GetAllKeys())
        {
            if (key.IsRevoked || key.ExpirationDate <= DateTimeOffset.UtcNow)
            {
                continue;
            }

            try
            {
                _ = key.Descriptor; // Decrypts the key.
            }
            catch (CryptographicException error)
            {
                throw new InvalidOperationException(
                    $"The stored session key {key.KeyId} was encrypted with a certificate that is in neither " +
                    $"{CertificateSetting} nor {OldCertificatesSetting}. If that certificate is lost, see README.md.", error);
            }
        }
    }

    private static X509Certificate2 Read(string setting, string value)
    {
        try
        {
            var pem = Encoding.UTF8.GetString(Convert.FromBase64String(value));
            var certificate = X509Certificate2.CreateFromPem(pem, pem);
            using var key = certificate.GetRSAPrivateKey();
            return key is null ? throw new CryptographicException("It does not use RSA.") : certificate;
        }
        catch (Exception error) when (error is FormatException or ArgumentException or CryptographicException)
        {
            throw new InvalidOperationException(
                $"{setting} does not hold a readable RSA certificate with its private key; see README.md.", error);
        }
    }

    /// <summary>Hides keys stored without encryption, so a session made with one is refused.</summary>
    private sealed class EncryptedKeysOnly(IXmlRepository stored) : IXmlRepository
    {
        public IReadOnlyCollection<XElement> GetAllElements() =>
            [.. stored.GetAllElements().Where(element =>
                element.Name != "key" || element.Descendants().Any(part => part.Name.LocalName == "encryptedSecret"))];

        public void StoreElement(XElement element, string friendlyName) => stored.StoreElement(element, friendlyName);
    }
}
