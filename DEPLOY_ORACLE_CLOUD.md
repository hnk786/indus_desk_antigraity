# Deploying VectorEdge on Oracle Cloud Always Free + Cloudflare (₹0/mo Forever)

This setup gives you **2 OCPUs, 12 GB RAM, up to 200 GB persistent disk, 10 TB/mo outbound bandwidth**, 24/7 uptime (no sleeping), ultra-low latency to NSE/brokers (**Mumbai** or **Hyderabad** region), and **unlimited free static CDN caching + GeoIP headers** via Cloudflare.

---

## Step 1 — Create Oracle Cloud Always Free VM
1. Sign up at https://cloud.oracle.com/ (choose Home Region: **India West (Mumbai)** or **India South (Hyderabad)**).
2. Go to **Compute → Instances → Create Instance**:
   - **Image:** Ubuntu 24.04 Minimal (aarch64)
   - **Shape:** `VM.Standard.A1.Flex` (**Always Free eligible**) → `2 OCPUs`, `12 GB RAM`
   - **Boot Volume:** `50 GB` (plenty for 365 MB+ SQLite warehouses; Always Free includes up to 200 GB)
   - **SSH Key:** Download your `.key` file.
3. Open **Virtual Cloud Network → Subnet → Default Security List → Add Ingress Rules**:
   - TCP `80` (source `0.0.0.0/0`)
   - TCP `443` (source `0.0.0.0/0`)

---

## Step 2 — Point Domain Through Cloudflare (Free)
1. Add your domain to Cloudflare Free.
2. Create an `A` record: `app` → `<YOUR_ORACLE_PUBLIC_IP>` with **Proxy status: Proxied (Orange Cloud ON)**.
3. Under **SSL/TLS**, set mode to **Full (strict)**.
4. *(Bonus)* Cloudflare automatically sends `cf-ipcountry`, `cf-region`, and `cf-ipcity` headers directly to VectorEdge's built-in **Usage & Audience Tracker** — zero external GeoIP API calls!
5. Under **Caching → Cache Rules**, optionally add:
   - Cache `/assets/*`, `/tutorials/audio/*`, and `/landing/*` → **Edge TTL: 1 month** (0 origin traffic for repeat visitors!).

---

## Step 3 — First-Time Server Setup (SSH into VM)
```bash
# 1. Open Ubuntu OS firewall for 80/443
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save || true

# 2. Install Docker + Compose plugin
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
newgrp docker

# 3. Clone your repo
git clone https://github.com/hnk786/indus_desk_antigraity.git vectoredge
cd vectoredge

# 4. Configure secrets & domain
cp .env.example .env 2>/dev/null || nano .env
nano Caddyfile   # replace app.yourdomain.com with your real domain
```

---

## Step 4 — Optional: Upload Existing Local SQLite Warehouses (`server/.cache/`)
From your Windows PowerShell terminal, copy your already-backfilled DBs straight onto the VM so you start with 100% of your historical bars:
```powershell
scp -i path\to\oracle.key server\.cache\*.db ubuntu@<ORACLE_IP>:~/vectoredge/server/.cache/
```

---

## Step 5 — Launch 24/7!
```bash
docker compose up -d --build
docker compose logs -f vectoredge
```
Verify live health: `https://app.yourdomain.com/api/health`

### Updating Later (1 Command)
```bash
cd ~/vectoredge && git pull origin main && docker compose up -d --build
```
Your SQLite databases (`./server/.cache`) and media/config (`./server/data`) survive every rebuild untouched.

### Alternative Without Docker (`pm2`)
```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
sudo npm i -g pm2
npm ci --legacy-peer-deps && npm run build
pm2 start ecosystem.config.cjs && pm2 save && pm2 startup
```
