# PrimeLeads

Lead intelligence, brand-matched demo website generator, and cold outreach engine for solo freelance web developers. Runs on free-tier tools (OpenStreetMap Overpass, Nominatim, WordPress mShots, Pexels, Google Gemini 2.5 Flash, and local IndexedDB via Dexie).

## Local Development

1. Copy `.env.local.example` to `.env.local` (or set secrets in your environment):
   - `GEMINI_API_KEY` — Google AI Studio API key (free tier)
   - `PEXELS_KEY` — Optional Pexels API key (free tier, 200 req/hr)
   - `PSI_KEY` — Optional Google PageSpeed Insights key
2. Install dependencies and start the app:
   ```bash
   npm install
   npm run dev
   ```
3. Open `http://localhost:3000`.

## Deploying to Cloudflare Pages (Self-Hosted)

### 1. Create the Cloudflare Pages project from GitHub
1. Push this repository to GitHub.
2. Open the **Cloudflare Dashboard** → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**.
3. Select your repository and configure:
   - Build command: `npm run build`
   - Build output directory: `dist`

### 2. Create the KV Namespace for 14-Day Expiring Demos
Run the Wrangler CLI locally to create production and preview KV namespaces:
```bash
npx wrangler kv namespace create DEMOS
npx wrangler kv namespace create DEMOS --preview
```
Copy the returned `id` and `preview_id` into `wrangler.toml`:
```toml
[[kv_namespaces]]
binding = "DEMOS"
id = "<your-kv-namespace-id>"
preview_id = "<your-preview-kv-id>"
```

### 3. Add Environment Variables in Cloudflare Pages
In **Cloudflare Dashboard** → **Pages** → **primeleads** → **Settings** → **Environment variables**:
- Add `GEMINI_API_KEY` (mark as Secret / Encrypted)
- Add `PEXELS_KEY` (mark as Secret / Encrypted)
- Optional: Add `PSI_KEY`

### 4. Deploy
Push to your main branch for automatic GitHub deploys, or deploy manually with Wrangler:
```bash
npm run build
npx wrangler pages deploy dist
```

### 5. Verify the KV Binding
1. Open **Cloudflare Dashboard** → **Workers & Pages** → **primeleads** → **Settings** → **Functions** → **KV namespace bindings**.
2. Confirm variable name `DEMOS` is bound to your `DEMOS` KV namespace.
3. Generate a demo site from any lead page and open `/demo/<slug>` to confirm it renders with `X-Robots-Tag: noindex` and tracks view counts.
