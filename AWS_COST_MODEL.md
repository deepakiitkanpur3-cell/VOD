# AWS Cost Model — 10,000 Users, Production

**Date:** 2026-07-13 · **Region assumed:** `ap-south-1` (Mumbai)

> **On the dollar figures.** Unit prices below are **list-price estimates** and must be
> verified against the AWS Pricing Calculator before anyone commits a budget. What is
> robust — and what this document is really for — are the **ratios and the sensitivities**.
> Those hold even if every unit price drifts by 30%, because they come from the physics of
> video, not from a price sheet.

---

## 0. Inputs

| Input | Value | Source |
|---|---|---|
| Current users | 300 | given |
| Current egress | 3 GB/month, platform-wide | given |
| Target users | 10,000 | given |
| Target usage | 2.5 viewing-hrs/user/month | given ("2–3 hrs") |
| Load shape | Very spiky (exam weeks) | given |
| Transcoder | **Does not exist yet** | `TRANSCODER_DESIGN.md` |

### 0.1 What today's number actually tells us

$$\frac{3\ \text{GB}}{300\ \text{users}} = 10\ \text{MB/user/month} \approx 30\ \text{seconds of 720p video}$$

**The platform is dormant.** This is a pilot, not a production load. It is therefore
*mathematically invalid* to extrapolate the current bill linearly — the per-user usage
itself is about to change by ~285×, on top of a 33× user growth:

$$\underbrace{33.3\times}_{\text{more users}} \times \underbrace{285\times}_{\text{more usage/user}} \approx \mathbf{9{,}500\times}$$

Anyone reasoning from "we only spend a little today" will be wrong by four orders of
magnitude. Everything below is built bottom-up from watch-hours instead.

---

## 1. The physics: bytes per viewing-hour

Everything downstream flows from one conversion:

$$\text{GB per hour} = \frac{\text{bitrate}_{\text{Mbps}} \times 3600\ \text{s}}{8\ \text{bits/byte} \times 1000}$$

| Stream | Bitrate | GB / viewing-hour |
|---|---|---|
| 360p | 0.8 Mbps | 0.36 |
| 720p | 2.8 Mbps | 1.26 |
| 1080p | 5.0 Mbps | 2.25 |
| **Raw source (today — no transcoder)** | **~8 Mbps** | **3.60** |

**This table is the whole cost model.** Egress, and therefore ~80% of the bill, is a linear
function of the number in the right-hand column.

---

## 2. Demand model

### 2.1 Watch-hours

$$W = 10{,}000\ \text{users} \times 2.5\ \frac{\text{hrs}}{\text{user·month}} = \mathbf{25{,}000\ \text{watch-hours/month}}$$

### 2.2 Egress — the two scenarios that matter

**Scenario A — today's architecture (no transcoder, raw file served):**

$$E_A = 25{,}000\ \text{hrs} \times 3.60\ \frac{\text{GB}}{\text{hr}} = \mathbf{90{,}000\ \text{GB} = 90\ \text{TB/month}}$$

**Scenario B — with the ABR ladder.** Assume a rung mix (campus wifi + mobile):

| Rung | Share | GB/hr | Contribution |
|---|---|---|---|
| 360p | 30% | 0.36 | 0.108 |
| 720p | 55% | 1.26 | 0.693 |
| 1080p | 15% | 2.25 | 0.338 |
| | | **Weighted mean** | **1.139 GB/hr** |

$$E_B = 25{,}000 \times 1.139 = \mathbf{28{,}475\ \text{GB} \approx 28.5\ \text{TB/month}}$$

$$\boxed{\frac{E_A}{E_B} = \frac{90.0}{28.5} = \mathbf{3.16\times}}$$

**The transcoder alone cuts egress by 68%, before a single AWS decision is made.** This is
the single largest lever in the entire system and it is independent of pricing, region, or
vendor.

**Scenario B′ — aggressive rung policy.** Default mobile to 360p, serve 1080p only on
explicit request (60/35/5):

$$\bar{b} = 0.6(0.36) + 0.35(1.26) + 0.05(2.25) = 0.770\ \text{GB/hr}$$
$$E_{B'} = 25{,}000 \times 0.770 = \mathbf{19{,}250\ \text{GB} \approx 19.3\ \text{TB/month}}$$

A **further 32% cut** from a *default-selection policy* — i.e. from configuration, not
infrastructure. Nearly free.

### 2.3 Peak concurrency — Little's Law

Average concurrency follows directly from **Little's Law** ($L = \lambda W$), which here
reduces to total watch-hours over elapsed hours:

$$L_{\text{avg}} = \frac{25{,}000\ \text{watch-hrs}}{730\ \text{hrs/month}} = 34.2\ \text{concurrent viewers}$$

But you told me the load is **very spiky**, so the average is nearly useless for sizing.
Model the exam-week concentration explicitly:

- Let **50%** of monthly watch-hours fall in a **7-day** exam window.
- Within a day, watch-hours concentrate into ~**8 active hours**.
- Apply an intra-hour burst factor of **~1.8×**.

$$L_{\text{peak}} = \underbrace{\frac{25{,}000 \times 0.5}{7\ \text{days}}}_{1{,}786\ \text{hrs/day}} \times \frac{1}{8\ \text{hrs}} \times 1.8 \approx \mathbf{400\ \text{concurrent viewers}}$$

Peak-to-average ratio:

$$\frac{L_{\text{peak}}}{L_{\text{avg}}} = \frac{400}{34.2} \approx 11.7\times$$

**Sizing on the average would under-provision by ~12×.** This ratio is *the* argument for
autoscaling + CDN offload over a fat always-on fleet.

**Peak throughput:**

$$\text{Mbps}_{\text{peak}} = 400 \times 2.53\ \text{Mbps (ABR mean)} \approx \mathbf{1.0\ \text{Gbps}}$$

Without the transcoder: $400 \times 8 = \mathbf{3.2\ \text{Gbps}}$ — which, note, is a
3.2 Gbps sustained pipe you would have to serve **out of Node processes**.

---

## 3. Storage model

Assume **500 new lecture-hours/month** *(⚠ assumption — correct this; it drives storage
linearly)*.

| Policy | GB per lecture-hour | Added GB/month | After 12 months |
|---|---|---|---|
| Ladder only (360+720+1080) | 0.36 + 1.26 + 2.25 = **3.87** | 1,935 | **23.2 TB** |
| Ladder **+ keep original** | 3.87 + 3.60 = **7.47** | 3,735 | **44.8 TB** |

**Keeping the original nearly doubles storage** (1.93×). It buys you the ability to
re-transcode if you later change the ladder. See §6 for the verdict.

### 3.1 Storage medium — a 12× spread

This is the most under-appreciated number in the whole analysis:

| Medium | ~$/GB-month | 23.2 TB costs | Multiple |
|---|---|---|---|
| **S3 Standard** | 0.025 | **$580/mo** | **1.0×** |
| S3 Standard-IA (>90 days) | 0.0138 | $320/mo | 0.55× |
| EBS gp3 | 0.080 | $1,856/mo | 3.2× |
| **EFS Standard** | **0.300** | **$6,960/mo** | **12.0×** |

**EFS — the "easy" fix for the local-disk problem (§6.1 of `AWS_COST_CONTEXT.md`) — is 12×
the cost of S3 for the same bytes.** At 23 TB it alone would cost more than the entire
optimized architecture. This effectively kills EFS as a serious option and makes the S3
migration a *cost* decision, not just an architecture one.

---

## 4. Transcoding compute — build vs buy

500 source-hours/month, 3-rung ladder. Empirically, an x264 `medium`-preset ladder runs at
roughly **2 vCPU-hours per source hour**.

$$C = 500\ \text{hrs} \times 2 = 1{,}000\ \text{vCPU-hours/month}$$

**Option A — self-hosted on Spot (the approved design).** On a 4-vCPU Graviton
(`c7g.xlarge`), Spot ≈ $0.03/hr:

$$\frac{1{,}000\ \text{vCPU-hr}}{4\ \text{vCPU}} \times \$0.03 = \mathbf{\$7.50/month}$$

Even at 4× that for overhead, retries and idle: **~$30/month.**

**Option B — AWS Elemental MediaConvert.** ~$0.012/min per HD output:

$$500\ \text{hrs} \times 60 = 30{,}000\ \text{source-min} \times 3\ \text{renditions} = 90{,}000\ \text{output-min}$$
$$90{,}000 \times \$0.012 = \mathbf{\$1{,}080/month}$$

$$\boxed{\frac{\text{MediaConvert}}{\text{Spot}} \approx \frac{1{,}080}{30} \approx \mathbf{36\times}}$$

**Verdict: build it.** The approved design (BullMQ + separate worker process) is already the
right call, and it is right by a factor of ~36. Transcoding is bursty, interruption-tolerant
and idempotent — a textbook Spot workload. MediaConvert would only win at very low volume
where you value zero ops over ~$1k/month.

---

## 5. Database

`video_views` grows at one row per viewer per **10 seconds** of playback
(`videos.ts:407-408`):

$$R = 25{,}000\ \text{hrs} \times \frac{3600\ \text{s/hr}}{10\ \text{s/row}} = \mathbf{9{,}000{,}000\ \text{rows/month}}$$

That is **108 M rows/year**. At ~100 B/row incl. index overhead ≈ **11 GB/year** — storage
is *not* the problem. The problem is that `analytics.ts:94-124` runs a **full aggregation
over the org's entire view history on every dashboard load**, with **no supporting index**
(no `(video_id, viewed_at)` composite, no index on `source`) and an RLS correlated subquery
on top.

Two fixes, both cheap now and expensive later:

1. **Raise the throttle 10s → 30s.** Linear, immediate: $9M \to 3M$ rows/month, a **3×
   reduction** in write volume and table growth, for a one-line change and negligible loss
   of analytics fidelity.
2. **Add the composite index + a nightly rollup table.** Turns an $O(\text{history})$ scan
   into an $O(\text{days})$ lookup. Do this *before* the table passes ~10 M rows.

RDS sizing is driven by the connection pattern, not the data: `db/client.ts` checks out a
dedicated connection and issues **3 round-trips per authenticated query** (RLS `set_config`
→ query → reset), on a pool that defaults to **max=10 per process**. Budget
`10 × N_instances` connections and **price RDS Proxy** — this is your first throughput
ceiling, well before CPU.

---

## 6. Architecture comparison

Three options, fully costed. Egress dominates everything, so read that row first.

| | **Opt 1: As-is** (single EC2, Node streams, EBS) | **Opt 2: EFS** (multi-instance, shared FS) | **Opt 3: S3 + CloudFront + transcoder** |
|---|---|---|---|
| Egress | 90 TB @ ~$0.109 → **$9,810** | 90 TB → **$9,810** | 19.3 TB @ ~$0.109 → **$2,100** |
| Storage (yr-1, 23 TB) | EBS gp3 → **$1,856** | EFS → **$6,960** | S3 (+IA lifecycle) → **$400** |
| API compute | 3–4 large (streaming bytes) → **$400** | 3–4 large → **$400** | 2 small (API only) → **$130** |
| Transcode | — | — | Spot → **$30** |
| RDS (t4g.large, Multi-AZ) | $240 | $240 | $240 |
| ElastiCache + ALB | $40 | $40 | $40 |
| **Monthly total** | **≈ $12,350** | **≈ $17,450** | **≈ $2,940** |
| **₹/month** (@ ₹83) | **≈ ₹10.2 L** | **≈ ₹14.5 L** | **≈ ₹2.4 L** |
| Horizontally scalable? | ❌ single instance | ⚠️ yes, but see §3.1 | ✅ fully |
| HA? | ❌ | ✅ | ✅ |

$$\boxed{\frac{\text{Opt 1}}{\text{Opt 3}} = \frac{12{,}350}{2{,}940} \approx \mathbf{4.2\times}\qquad \frac{\text{Opt 2}}{\text{Opt 3}} \approx \mathbf{5.9\times}}$$

**Option 3 is ~4–6× cheaper *and* is the only one that scales and has HA.** The "cheap,
easy" options are neither cheap nor easy. Note especially that **Option 2 (EFS) — the
minimal-code-change fix — is the *most expensive* of the three**, because EFS storage at
$0.30/GB swamps the savings.

### 6.1 Where the money actually goes (Option 3)

$$\text{Egress } \$2{,}100 = 71\%\ \text{of the bill}$$

Everything else — compute, database, cache, load balancer — sums to **~$440, under 15%**.

**Corollary that should drive every decision from here:** optimizing compute is nearly
pointless. Squeezing 30% out of your ECS bill saves ~$40/month. Squeezing 30% out of your
*bitrate* saves ~$630/month. **Bytes are the product; everything else is noise.**

---

## 7. Sensitivity analysis

Total cost is approximately linear in two variables:

$$\text{Cost} \approx k \cdot \underbrace{W}_{\text{watch-hours}} \cdot \underbrace{\bar{b}}_{\text{mean bitrate}} + \text{(fixed)}$$

Elasticity is therefore **1.0** for both — a 1% change in either produces a 1% change in the
bill. This makes the priority list unambiguous:

| Lever | Change | Egress impact | Effort |
|---|---|---|---|
| **Ship the transcoder** | 8 Mbps → 1.14 Mbps mean | **−68%** | Already designed |
| **Default to 360p on mobile** | 1.14 → 0.77 GB/hr | **−32%** | Config only |
| Cap 1080p (or drop the rung) | removes 0.34 GB/hr of the mean | −20% | Config only |
| Raise view-ping throttle 10s→30s | (DB only) | −67% DB writes | One line |
| CloudFront cache hit ratio | HLS segments are immutable → ~95%+ | origin egress → ~0 | Comes free with HLS |
| Squeeze ECS/RDS | — | **−1.5% of total** | High |

**The risk is usage, not price.** If usage lands at 8 hrs/user/month instead of 2.5 (a
plausible outcome once recordings become the primary study channel — you flagged exam-week
spikes yourself), then:

$$W = 80{,}000\ \text{hrs} \implies E = 61.6\ \text{TB} \implies \text{egress} \approx \$6{,}700/\text{mo}$$

**Cost is 3.2× higher, entirely from a behavioural variable you don't control.** This is the
strongest possible argument for building the bitrate levers *now*, while they're
configuration changes, rather than discovering you need them under load.

---

## 8. Recommended plan, in ROI order

1. **Ship the transcoder** (already designed, `TRANSCODER_DESIGN.md`). **−68% egress.**
   This is the highest-value work item in the entire project, and it is *already scoped*.
2. **Migrate storage to S3 + serve via CloudFront signed URLs.** Kills the local-disk
   scaling blocker and the EFS trap in one move. The **media tokens shipped on 2026-07-13
   are already the right shape for CloudFront signed URLs** — the hard part is done.
3. **Set an aggressive default rung policy** (360p default on mobile). **−32% more egress,
   for a config change.**
4. **Fix `video_views`**: throttle 10s → 30s, add the composite index, add a rollup table.
   Cheap now; a migration nightmare at 100 M rows.
5. **Fix the storage leak** — `DELETE /api/videos/:id` never unlinks the file
   (`videos.ts:354`), so deleted videos consume S3 storage forever. At $0.025/GB this
   quietly compounds.
6. **Then, and only then**, tune compute. It's under 15% of the bill.

### Pilot bridge (300 → ~2,000 users)

At current scale, egress is ~$0. A **single `t4g.medium` + EBS + RDS `t4g.micro`** runs
roughly **$60–90/month** and is entirely adequate. **Do not build the full architecture
today** — build the *transcoder* today (it is scale-independent and it is what makes the
10,000-user number affordable), and migrate to S3 + CloudFront when you cross ~1,000 active
users or ~2 TB/month of egress, whichever comes first.

---

## 9. Assumptions to correct

Every one of these moves the answer. Flagged so nobody mistakes a model for a measurement:

- **500 new lecture-hours/month** → drives storage linearly (§3). Pure guess; replace it.
- **8 Mbps average source bitrate** → drives Scenario A. Measure your actual uploads.
- **Rung mix 30/55/15** → drives the ABR mean. Will depend on real device/network mix.
- **50% of watch-hours in a 7-day exam window** → drives peak concurrency and therefore the
  instance count (§2.3).
- **2 vCPU-hours per source hour** for the ladder → benchmark it once ffmpeg lands; it's
  cheap to measure and it's the only input to §4.
- **All unit prices** → verify in the AWS Pricing Calculator for `ap-south-1`.
