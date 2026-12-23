using Microsoft.AspNetCore.DataProtection.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;

namespace Riffbook.Api.Data;

public class RiffbookDbContext(DbContextOptions<RiffbookDbContext> options)
    : DbContext(options), IDataProtectionKeyContext
{
    public DbSet<User> Users => Set<User>();
    public DbSet<AllowedUser> AllowedUsers => Set<AllowedUser>();
    public DbSet<Tab> Tabs => Set<Tab>();
    public DbSet<TabContent> TabContents => Set<TabContent>();
    public DbSet<ShareLink> ShareLinks => Set<ShareLink>();
    public DbSet<SyncMap> SyncMaps => Set<SyncMap>();
    public DbSet<DataProtectionKey> DataProtectionKeys => Set<DataProtectionKey>();

    protected override void ConfigureConventions(ModelConfigurationBuilder configuration)
    {
        configuration.Properties<TabContentKind>().HaveConversion<string>();
        configuration.Properties<TabFormat>().HaveConversion<TabFormatConverter>();
    }

    protected override void OnModelCreating(ModelBuilder model)
    {
        model.Entity<User>(user =>
        {
            user.ToTable("User");
            user.HasIndex(u => u.GoogleSubject).IsUnique();
        });

        model.Entity<AllowedUser>(allowed =>
        {
            allowed.ToTable("AllowedUser");
            allowed.HasIndex(a => a.Email).IsUnique();

            // Sign-in will seed the owner's email from configuration; other rows are
            // added in SQL, so an email alone must be enough.
            allowed.Property(a => a.Id).HasDefaultValueSql("gen_random_uuid()");
            allowed.Property(a => a.AddedAtUtc).HasDefaultValueSql("now()");
        });

        model.Entity<Tab>(tab =>
        {
            tab.ToTable("Tab");
            tab.HasOne<User>().WithMany().HasForeignKey(t => t.OwnerId);

            // Deleting an original keeps its converted copies.
            tab.HasOne<Tab>().WithMany().HasForeignKey(t => t.DerivedFromTabId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        model.Entity<TabContent>(content =>
        {
            content.ToTable("TabContent");
            content.HasOne<Tab>().WithMany().HasForeignKey(c => c.TabId);
            content.HasIndex(c => new { c.TabId, c.Kind }).IsUnique();
        });

        model.Entity<ShareLink>(link =>
        {
            link.ToTable("ShareLink");
            link.HasOne<Tab>().WithMany().HasForeignKey(l => l.TabId);
            link.HasIndex(l => l.Token).IsUnique();

            // One active link per tab; revoked links stay as history.
            link.HasIndex(l => l.TabId).IsUnique().HasFilter("\"RevokedAtUtc\" IS NULL");
        });

        model.Entity<SyncMap>(sync =>
        {
            sync.ToTable("SyncMap");
            sync.Property(s => s.PointsJson).HasColumnType("jsonb");
            sync.HasOne<Tab>().WithMany().HasForeignKey(s => s.TabId);
            sync.HasIndex(s => new { s.TabId, s.RecordingKey }).IsUnique();
        });

        model.Entity<DataProtectionKey>().ToTable("DataProtectionKey");
    }

    private sealed class TabFormatConverter() : ValueConverter<TabFormat, string>(
        format => format.ToString().ToLowerInvariant(),
        text => Enum.Parse<TabFormat>(text, true));
}
