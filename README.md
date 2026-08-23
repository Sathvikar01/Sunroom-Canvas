# Sunroom Canvas

Sunroom Canvas is a collaborative whiteboard app built as a single Node.js service. The same service serves:

- the website UI
- the REST API
- the WebSocket collaboration channel

That means the simplest Render deployment is one Web Service, not separate frontend and backend services.

## Local Run

`npm start` is a single-node workflow only. Do not launch `node server.js` multiple times from the same repo and expect a cluster. If you need multiple nodes locally, use Docker Compose or `npm run dev:cluster`.

```bash
npm install
npm start
```

Open `http://127.0.0.1:8080/`.

## Local Cluster

Docker Compose is the preferred local cluster workflow because it gives you one stable frontend entrypoint and keeps the three RAFT nodes isolated behind it.

### Docker Compose

```bash
docker compose up -d --build
```

Open the app at:

- `http://127.0.0.1:3000`

Cluster nodes remain available for direct inspection at:

- `http://127.0.0.1:9081`
- `http://127.0.0.1:9082`
- `http://127.0.0.1:9083`

Stop and remove the local cluster with:

```bash
docker compose down -v
```

### Process-Based Cluster

If you want a lightweight host-process cluster instead of Docker:

```bash
npm run dev:cluster
```

That starts three nodes with separate `NODE_ID`, `PORT`, `PEER_URLS`, and `DATA_DIR` values.

### What Not To Do

- Do not start multiple plain `node server.js` processes from the same repo.
- Do not rely on automatic port hopping to create extra nodes.
- Do not share one `DATA_DIR` across multiple live processes.

## Render Deployment

This repo includes [`render.yaml`](./render.yaml) so Render can create the service with the right defaults.

### Why the Render setup looks like this

- `PORT` is provided by Render automatically.
- `PUBLIC_ORIGIN` is optional because the app now falls back to Render's `RENDER_EXTERNAL_URL`.
- `DATA_DIR` points at `/var/data/node-1` so board data and uploaded assets survive restarts when a persistent disk is attached.
- `PEER_URLS` is left empty for a single-service deployment.

### Deploy with Blueprint

1. Push this repo to GitHub.
2. In Render, click `New +`.
3. Choose `Blueprint`.
4. Connect your GitHub account if Render asks.
5. Select this repository.
6. Render will detect [`render.yaml`](./render.yaml).
7. Review the generated service:
   - Type: `Web Service`
   - Runtime: `Node`
   - Plan: `Starter`
   - Disk mount: `/var/data`
   - Health check: `/api/health`
8. If your users are closer to another region, update the region before deploying.
9. Click `Apply`.
10. Wait for the build and deploy to finish.
11. Open the generated `.onrender.com` URL.

### Deploy Manually Without Blueprint

1. In Render, click `New +`.
2. Choose `Web Service`.
3. Connect this GitHub repository.
4. Use these settings:
   - Runtime: `Node`
   - Build Command: `npm ci`
   - Start Command: `npm start`
   - Plan: `Starter`
5. Add a persistent disk:
   - Name: `sunroom-data`
   - Mount Path: `/var/data`
   - Size: `1 GB`
6. Add these environment variables:
   - `NODE_ID=node-1`
   - `NODE_NAME=Sunroom Render`
   - `DATA_DIR=/var/data/node-1`
7. Set the health check path to `/api/health`.
8. Create the service and wait for the deploy to finish.

### Notes

- A persistent disk is strongly recommended. Without it, boards and uploads can disappear on redeploys or restarts.
- This single-service Render setup is the best fit for the current codebase.
- If you later want a multi-node RAFT cluster on Render, that should be treated as a separate deployment design.
