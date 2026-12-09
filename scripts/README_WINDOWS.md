# Indus Equity Desk — Windows Python 3.13 Data Ingestion Setup

This guide explains how to run the concurrent 5-source ingestion runner (`scripts\ingest_indus_desk.py`) on Windows 10/11 with **Python 3.13** and schedule automated daily EOD updates via **Windows Task Scheduler**.

---

## 1. Prerequisites (Windows PowerShell)

1. Install **Python 3.13 (64-bit)** from `https://www.python.org/downloads/windows/` and check **"Add python.exe to PATH"**.
2. Verify installation in PowerShell:

```powershell
python --version
# Expected: Python 3.13.x
```

---

## 2. Create a Virtual Environment & Install Dependencies

From the project root directory in PowerShell:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install aiohttp firebase-admin
```

---

## 3. Configure Firebase Service Account Credentials

1. Open the Google Cloud / Firebase Console for project **`gen-lang-client-0259244324`**.
2. Navigate to **Project Settings → Service Accounts → Generate new private key**.
3. Save the downloaded JSON file securely outside the repo, for example:
   `C:\secrets\indus-equity-desk-sa.json`
4. Set the environment variable (or pass `--service-account` on the CLI):

```powershell
$env:GOOGLE_APPLICATION_CREDENTIALS = "C:\secrets\indus-equity-desk-sa.json"
$env:FIRESTORE_DATABASE_ID = "ai-studio-e08c5d87-9534-4e2d-b03f-f3c103c6995e"
```

> Never commit the Service Account JSON file to Git or place it inside `public/`.

---

## 4. Dry-Run & Selective CLI Execution

Test scraping, cookie handling, and quantitative scoring (VGM Grade, Piotroski F-Score, Beneish M-Score) without writing to Firestore:

```powershell
# Dry-run all 5 sources for 3 flagship tickers
python scripts\ingest_indus_desk.py --only nse,bse,fundamentals,macro,news --tickers RELIANCE,TCS,HDFCBANK --dry-run

# Dry-run only Macro & News RSS feeds
python scripts\ingest_indus_desk.py --only macro,news --dry-run
```

Run a full live EOD upsert into Firestore (batched in chunks of **400 documents**):

```powershell
python scripts\ingest_indus_desk.py `
  --service-account "C:\secrets\indus-equity-desk-sa.json" `
  --database-id "ai-studio-e08c5d87-9534-4e2d-b03f-f3c103c6995e" `
  --batch-size 400
```

### Supported CLI Flags

| Flag | Default | Description |
| :--- | :--- | :--- |
| `--only` | `nse,bse,fundamentals,macro,news` | Comma-separated subset of the 5 concurrent sources |
| `--tickers` | 24 flagship Nifty 500 leaders | Comma-separated NSE symbols (e.g., `RELIANCE,TCS,INFY`) |
| `--dry-run` | `false` | Runs all scrapers & quant scoring without writing to Firestore |
| `--service-account` | `$env:GOOGLE_APPLICATION_CREDENTIALS` | Path to Firebase Admin Service Account JSON |
| `--database-id` | `ai-studio-e08c5d87-9534-4e2d-b03f-f3c103c6995e` | Target Cloud Firestore named database ID |
| `--batch-size` | `400` | Firestore `writeBatch` chunk size (max 450) |
| `--max-workers` | `8` | `ThreadPoolExecutor` concurrency for quant calculations |

---

## 5. Automate Daily 6:15 PM IST Runs with Windows Task Scheduler

Create a helper PowerShell runner `C:\scripts\run_indus_eod.ps1`:

```powershell
Set-Location "C:\path\to\indus-equity-desk"
$env:GOOGLE_APPLICATION_CREDENTIALS = "C:\secrets\indus-equity-desk-sa.json"
.\.venv\Scripts\python.exe scripts\ingest_indus_desk.py --batch-size 400 *>> "C:\logs\indus_ingest.log"
```

Register the daily Monday–Friday **18:15 IST** scheduled task in an elevated PowerShell window:

```powershell
$action = New-ScheduledTaskAction `
  -Execute "powershell.exe" `
  -Argument "-NoProfile -ExecutionPolicy Bypass -File C:\scripts\run_indus_eod.ps1"

$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday,Tuesday,Wednesday,Thursday,Friday -At 6:15PM

$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 20)

Register-ScheduledTask `
  -TaskName "IndusEquityDesk_EOD_Ingest" `
  -Action $action `
  -Trigger $trigger `
  -Settings $settings `
  -Description "Concurrent 5-source NSE/BSE/Fundamentals/Macro/News EOD sync to Firestore"
```

Verify and test-run the scheduled task immediately:

```powershell
Start-ScheduledTask -TaskName "IndusEquityDesk_EOD_Ingest"
Get-ScheduledTaskInfo -TaskName "IndusEquityDesk_EOD_Ingest"
```
