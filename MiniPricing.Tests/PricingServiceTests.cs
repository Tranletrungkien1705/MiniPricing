using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using MiniPricing.Data;
using MiniPricing.Services;
using Xunit;

namespace MiniPricing.Tests;

public class PricingServiceTests
{
    private static async Task<(AppDbContext db, PricingService svc, SqliteConnection conn)> NewCtx()
    {
        var conn = new SqliteConnection("DataSource=:memory:");
        conn.Open();
        var opt = new DbContextOptionsBuilder<AppDbContext>().UseSqlite(conn).Options;
        var db = new AppDbContext(opt);
        await Seeder.SeedAsync(db);
        return (db, new PricingService(db, new TenantContext()), conn);
    }

    [Fact]
    public async Task CreateList_RejectsInvalidDateRange()
    {
        var (_, svc, conn) = await NewCtx();
        using (conn)
        {
            await Assert.ThrowsAsync<InvalidOperationException>(() =>
                svc.CreateListAsync(new CreateListDto("PL-BAD", "Bảng lỗi", DateTime.Today.AddDays(10), DateTime.Today)));
        }
    }

    [Fact]
    public async Task SetPrice_BlocksNonDraft_AndBlocksNonPositivePrice()
    {
        var (_, svc, conn) = await NewCtx();
        using (conn)
        {
            await Assert.ThrowsAsync<InvalidOperationException>(() =>
                svc.SetPriceAsync("PL-2026-Q2", new SetPriceDto("XM-ALPHA-150", "Default", 10_000)));
            await Assert.ThrowsAsync<InvalidOperationException>(() =>
                svc.SetPriceAsync("PL-2026-Q3", new SetPriceDto("XM-ALPHA-150", "Default", 0)));
        }
    }

    [Fact]
    public async Task Activate_ExpiresOverlappingActiveLists_AndResolvesTierFallback()
    {
        var (db, svc, conn) = await NewCtx();
        using (conn)
        {
            await svc.CreateListAsync(new CreateListDto("PL-FLASH", "Khuyến mãi", DateTime.Today.AddDays(-1), DateTime.Today.AddDays(5)));
            await svc.SetPriceAsync("PL-FLASH", new SetPriceDto("XM-NEW-1", "Default", 25_000_000));
            await svc.ActivateAsync("PL-FLASH");

            var q2 = await db.PriceLists.FirstAsync(x => x.Code == "PL-2026-Q2");
            Assert.Equal("Expired", q2.Status);

            var res = await svc.ResolvePriceAsync("XM-NEW-1", "VIP", DateTime.Today.ToString("yyyy-MM-dd"));
            var json = System.Text.Json.JsonSerializer.Serialize(res);
            Assert.Contains("\"found\":true", json);
            Assert.Contains("25000000", json);
            Assert.Contains("\"tier\":\"Default\"", json);
        }
    }

    [Fact]
    public async Task Seeder_IsIdempotent_AndSeeds4ListsAnd20PlusItems()
    {
        var (db, _, conn) = await NewCtx();
        using (conn)
        {
            await Seeder.SeedAsync(db);
            Assert.Equal(4, await db.PriceLists.CountAsync());
            Assert.True(await db.PriceItems.CountAsync() >= 20);
        }
    }
}
