# Car Management Application

React + Node Express + MySQL app for authenticated users to create, search, view, edit, and delete their own car products.

## Setup

1. Install dependencies:

```bash
npm install
```

2. Create `.env` from `.env.example` and update the MySQL credentials:

```bash
cp .env.example .env
```

3. Start the app:

```bash
npm run dev
```

This starts both the Express API and the Vite React frontend together. The API creates the configured MySQL database and tables on startup.

## API Routes

- `POST /api/users` or `POST /api/auth/signup` - create user
- `POST /api/auth/login` - login
- `GET /api/me` - current authenticated user
- `POST /api/products` - create car with up to 10 images
- `GET /api/products?search=keyword` - list/search authenticated user's cars
- `GET /api/products/:id` - car detail
- `PUT /api/products/:id` - update car details and images
- `DELETE /api/products/:id` - delete car

Authenticated routes require:

```http
Authorization: Bearer <token>
```

## Render Backend Deploy

If Render is connected to the repository root, use these settings:

```bash
Build Command: npm install
Start Command: npm start
```

The root `package.json` installs and starts the backend from the `carmanagement`
folder, so Render will not fail while looking for `/opt/render/project/src/package.json`.

Set these Render environment variables before starting the service:

```bash
MYSQL_HOST
MYSQL_PORT
MYSQL_USER
MYSQL_PASSWORD
MYSQL_DATABASE
MYSQL_SSL
MYSQL_SSL_CA
TOKEN_SECRET
CLIENT_ORIGIN
```

For Aiven MySQL, set `MYSQL_SSL=true`. If you copy Aiven's CA certificate into
`MYSQL_SSL_CA`, keep the certificate text exactly as Aiven provides it.

## Vercel Frontend Deploy

Set this Vercel environment variable so the React app calls the Render backend:

```bash
VITE_API_URL=https://car-management-3w4n.onrender.com/api
```

After saving the variable, redeploy the Vercel app.

If Vercel is connected to the repository root, use:

```bash
Build Command: npm run build
Output Directory: carmanagement/dist
```

If Vercel Root Directory is `carmanagement`, use:

```bash
Build Command: npm run build
Output Directory: dist
```
