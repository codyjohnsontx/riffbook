using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace Riffbook.Api.Data.Migrations;

/// <inheritdoc />
public partial class _20261223102556_InitialCreate : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "AllowedUser",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                Email = table.Column<string>(type: "text", nullable: false),
                AddedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "now()")
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_AllowedUser", x => x.Id);
            });

        migrationBuilder.CreateTable(
            name: "DataProtectionKey",
            columns: table => new
            {
                Id = table.Column<int>(type: "integer", nullable: false)
                    .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                FriendlyName = table.Column<string>(type: "text", nullable: true),
                Xml = table.Column<string>(type: "text", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_DataProtectionKey", x => x.Id);
            });

        migrationBuilder.CreateTable(
            name: "User",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "uuid", nullable: false),
                GoogleSubject = table.Column<string>(type: "text", nullable: false),
                Email = table.Column<string>(type: "text", nullable: false),
                CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_User", x => x.Id);
            });

        migrationBuilder.CreateTable(
            name: "Tab",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "uuid", nullable: false),
                OwnerId = table.Column<Guid>(type: "uuid", nullable: false),
                Title = table.Column<string>(type: "text", nullable: false),
                Artist = table.Column<string>(type: "text", nullable: true),
                Instruments = table.Column<string>(type: "text", nullable: false),
                Tunings = table.Column<string>(type: "text", nullable: false),
                SourceFormat = table.Column<string>(type: "text", nullable: false),
                IsDraft = table.Column<bool>(type: "boolean", nullable: false),
                DerivedFromTabId = table.Column<Guid>(type: "uuid", nullable: true),
                CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                UpdatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                LastPlayedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Tab", x => x.Id);
                table.ForeignKey(
                    name: "FK_Tab_Tab_DerivedFromTabId",
                    column: x => x.DerivedFromTabId,
                    principalTable: "Tab",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.SetNull);
                table.ForeignKey(
                    name: "FK_Tab_User_OwnerId",
                    column: x => x.OwnerId,
                    principalTable: "User",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "ShareLink",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "uuid", nullable: false),
                TabId = table.Column<Guid>(type: "uuid", nullable: false),
                Token = table.Column<string>(type: "text", nullable: false),
                CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                RevokedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_ShareLink", x => x.Id);
                table.ForeignKey(
                    name: "FK_ShareLink_Tab_TabId",
                    column: x => x.TabId,
                    principalTable: "Tab",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "SyncMap",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "uuid", nullable: false),
                TabId = table.Column<Guid>(type: "uuid", nullable: false),
                RecordingKey = table.Column<string>(type: "text", nullable: false),
                PointsJson = table.Column<string>(type: "jsonb", nullable: false),
                UpdatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_SyncMap", x => x.Id);
                table.ForeignKey(
                    name: "FK_SyncMap_Tab_TabId",
                    column: x => x.TabId,
                    principalTable: "Tab",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "TabContent",
            columns: table => new
            {
                Id = table.Column<Guid>(type: "uuid", nullable: false),
                TabId = table.Column<Guid>(type: "uuid", nullable: false),
                Kind = table.Column<string>(type: "text", nullable: false),
                Format = table.Column<string>(type: "text", nullable: false),
                Bytes = table.Column<byte[]>(type: "bytea", nullable: false),
                Sha256 = table.Column<byte[]>(type: "bytea", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_TabContent", x => x.Id);
                table.ForeignKey(
                    name: "FK_TabContent_Tab_TabId",
                    column: x => x.TabId,
                    principalTable: "Tab",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateIndex(
            name: "IX_AllowedUser_Email",
            table: "AllowedUser",
            column: "Email",
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_ShareLink_TabId",
            table: "ShareLink",
            column: "TabId",
            unique: true,
            filter: "\"RevokedAtUtc\" IS NULL");

        migrationBuilder.CreateIndex(
            name: "IX_ShareLink_Token",
            table: "ShareLink",
            column: "Token",
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_SyncMap_TabId_RecordingKey",
            table: "SyncMap",
            columns: new[] { "TabId", "RecordingKey" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_Tab_DerivedFromTabId",
            table: "Tab",
            column: "DerivedFromTabId");

        migrationBuilder.CreateIndex(
            name: "IX_Tab_OwnerId",
            table: "Tab",
            column: "OwnerId");

        migrationBuilder.CreateIndex(
            name: "IX_TabContent_TabId_Kind",
            table: "TabContent",
            columns: new[] { "TabId", "Kind" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_User_GoogleSubject",
            table: "User",
            column: "GoogleSubject",
            unique: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "AllowedUser");

        migrationBuilder.DropTable(
            name: "DataProtectionKey");

        migrationBuilder.DropTable(
            name: "ShareLink");

        migrationBuilder.DropTable(
            name: "SyncMap");

        migrationBuilder.DropTable(
            name: "TabContent");

        migrationBuilder.DropTable(
            name: "Tab");

        migrationBuilder.DropTable(
            name: "User");
    }
}
