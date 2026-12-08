using Microsoft.EntityFrameworkCore;
using MiniPricing.Data;

namespace MiniPricing.Services;

/// <summary>Background worker tự động kích hoạt bảng giá Scheduled khi đến EffectiveFrom và hết hạn Active quá EffectiveTo.</summary>
public sealed class PriceScheduleWorker(IServiceProvider services, ILogger<PriceScheduleWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            await SeedingCoordinator.WaitUntilSeededAsync(services);
            await Task.Delay(TimeSpan.FromSeconds(5), stoppingToken);
        }
        catch
        {
            return;
        }

        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await ProcessScheduleAsync(stoppingToken);
            }
            catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
            {
                log.LogWarning(ex, "PriceScheduleWorker tick failed.");
            }

            try
            {
                await Task.Delay(TimeSpan.FromMinutes(1), stoppingToken);
            }
            catch (TaskCanceledException)
            {
                break;
            }
        }
    }

    private async Task ProcessScheduleAsync(CancellationToken ct)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var today = DateTime.Today;

        // 1. Expire active lists whose EffectiveTo < today
        var toExpire = await db.PriceLists
            .Where(l => l.Status == "Active" && l.EffectiveTo != null && l.EffectiveTo.Value.Date < today)
            .ToListAsync(ct);

        foreach (var l in toExpire)
        {
            l.Status = "Expired";
        }
        if (toExpire.Count > 0) await db.SaveChangesAsync(ct);

        // 2. Promote scheduled lists whose EffectiveFrom <= today
        var toPromote = await db.PriceLists
            .Where(l => l.Status == "Scheduled" && l.EffectiveFrom.Date <= today)
            .ToListAsync(ct);

        foreach (var l in toPromote)
        {
            var tenant = scope.ServiceProvider.GetRequiredService<ITenantContext>();
            tenant.OrgId = l.OrgId;
            var pricingSvc = scope.ServiceProvider.GetRequiredService<IPricingService>();
            try
            {
                await pricingSvc.ActivateAsync(l.Code, "schedule-worker");
            }
            catch (Exception ex)
            {
                log.LogWarning("Auto-activate scheduled list {Code} blocked: {Msg}", l.Code, ex.Message);
            }
        }
    }
}
