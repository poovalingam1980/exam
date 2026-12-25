# Sivagangai E-Descriptive Exam Portal (`exam.ceosvg.in`)

Dedicated lightweight Cloudflare Worker + GitHub Repository for **exam.ceosvg.in** (separate from `cg.ceosvg.in` / `svgnext`), sharing the same Cloudflare D1 databases (`cg_ceosvg_db`, `ceosvg-portal-db`), Private R2 bucket (`edesc-scripts`), and `AUTH_SECRET` for seamless One-Click SSO from `cg.ceosvg.in`.

## Deployment Steps (GitHub Desktop -> Cloudflare Workers)
1. Create a new GitHub repository (e.g., `poovalingam1980/exam-ceosvg`) and push these 5 files via GitHub Desktop.
2. In **Cloudflare Dashboard -> Workers & Pages -> Create -> Import a repository**, select `exam-ceosvg` and deploy (Cloudflare automatically reads `wrangler.jsonc` and binds `DB`, `PORTAL_DB`, and `EDESC_R2`).
3. In **exam-ceosvg -> Settings -> Variables and Secrets**, add these 3 Secrets:
   - `AUTH_SECRET` -> **Exact same value as `svgnext`** (enables seamless `cg.ceosvg.in` -> `exam.ceosvg.in` One-Click SSO!)
   - `GEMINI_API_KEY` -> Your `Sivagangai-E-Descriptive-Vision` `AQ.` Auth Key
   - `ADMIN_KEY` -> Your CEO / Admin Key
4. In **exam-ceosvg -> Settings -> Domains & Routes -> + Add -> Custom Domain**, enter `exam.ceosvg.in` and click **Add domain**.
