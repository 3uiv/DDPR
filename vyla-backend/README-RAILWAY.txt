Vyla backend - Railway deployment bundle

Start command: npm start
Health check: /health
Required runtime: Node.js 20+

Set any credentials as Railway service variables, never in source files:
- TMDB_API_KEY
- PENGU_MANIFEST (only if you use the Pengu source)
- FEBBOX_UI_TOKEN (only if you use Febbox)
- FLARESOLVERR_URL (only if you run FlareSolverr)
- VYLA_SOURCE_KEY (optional; defaults to vidlink; choose a key returned by /sources)

The backend exposes:
- GET /health
- GET /resolve/:type/:id

For series, pass ?season=1&episode=1.

Additional diagnostics:
- GET /sources lists active SDK source keys.
- GET /resolve/:type/:id?source=vidlink optionally selects a source.
