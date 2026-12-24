using Microsoft.EntityFrameworkCore;
using MiniPricing.Data;
using MiniPricing.Models;

namespace MiniPricing.Services;

/// <summary>Background worker tự động kích hoạt bảng giá Scheduled, hết hạn Active và leo thang SLA Deal Desk.</summary>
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
        // Hai tiến trình cùng chạy lúc deploy: tiến trình sau đợi rồi mới xét, để không làm trùng.
        await using var one = await VinaCore.Core.Data.VinaSafeMigrator.LockStartupAsync(db.Database.GetConnectionString()!, "minipricing-schedule", ct);
        var today = DateTime.Today;
        var now = DateTime.UtcNow;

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
            .AsNoTracking()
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

        // 3. Deal Desk SLA Escalation: PendingL1 overdue -> PendingL2 (+8h), PendingL2 overdue > 24h -> Expired
        var pendingSla = await db.PriceOverrideRequests
            .Where(o => (o.Status == "PendingL1" || o.Status == "PendingL2") && o.SlaDeadlineAt < now)
            .ToListAsync(ct);

        var slaChanged = false;
        foreach (var ov in pendingSla)
        {
            if (ov.Status == "PendingL1")
            {
                ov.Status = "PendingL2";
                ov.SlaDeadlineAt = now.AddHours(8);
                ov.DecisionNote = $"[SLA Auto-Escalation] Quá hạn L1 -> chuyển lên L2 CFO";
                db.PriceAuditLogs.Add(new PriceAuditLog
                {
                    OrgId = ov.OrgId,
                    EntityName = "PriceOverrideRequest",
                    EntityId = ov.OverrideCode,
                    Action = "SLA_ESCALATE_L2",
                    ItemCode = ov.ItemCode,
                    ChannelCode = ov.ChannelCode,
                    ActorId = "sla-worker",
                    ActorRole = "System",
                    Reason = $"Quá hạn SLA L1, tự động leo thang L2 CFO cho {ov.OverrideCode}",
                    CreatedAt = now
                });
                slaChanged = true;
            }
            else if (ov.Status == "PendingL2" && ov.SlaDeadlineAt < now.AddHours(-24))
            {
                ov.Status = "Expired";
                ov.DecidedAt = now;
                ov.DecisionNote = "[SLA Expired] Hết hạn chờ phê duyệt L2 (>24h)";
                db.PriceAuditLogs.Add(new PriceAuditLog
                {
                    OrgId = ov.OrgId,
                    EntityName = "PriceOverrideRequest",
                    EntityId = ov.OverrideCode,
                    Action = "SLA_EXPIRED",
                    ItemCode = ov.ItemCode,
                    ChannelCode = ov.ChannelCode,
                    ActorId = "sla-worker",
                    ActorRole = "System",
                    Reason = $"Deal Desk {ov.OverrideCode} hết hạn SLA L2",
                    CreatedAt = now
                });
                slaChanged = true;
            }
        }
        if (slaChanged) await db.SaveChangesAsync(ct);
    }
}
