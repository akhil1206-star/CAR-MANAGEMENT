import 'dotenv/config'
import cors from 'cors'
import crypto from 'node:crypto'
import express from 'express'
import fs from 'node:fs/promises'
import multer from 'multer'
import mysql from 'mysql2/promise'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const uploadDir = path.join(__dirname, 'uploads')

const PORT = Number(process.env.PORT || 5000)
const TOKEN_SECRET =
  process.env.TOKEN_SECRET || 'local-development-secret-change-me'
const DB_NAME = process.env.MYSQL_DATABASE || 'car_management'

if (!/^[A-Za-z0-9_]+$/.test(DB_NAME)) {
  throw new Error('MYSQL_DATABASE can contain only letters, numbers, and underscores.')
}

await fs.mkdir(uploadDir, { recursive: true })

let pool
const MYSQL_SSL_ENABLED = ['1', 'true', 'required'].includes(
  String(process.env.MYSQL_SSL || '').toLowerCase(),
)

const sslConfig = MYSQL_SSL_ENABLED
  ? {
      rejectUnauthorized: process.env.MYSQL_SSL_REJECT_UNAUTHORIZED !== 'false',
      ...(process.env.MYSQL_SSL_CA
        ? { ca: process.env.MYSQL_SSL_CA.replace(/\\n/g, '\n') }
        : {}),
    }
  : undefined

const dbConfig = {
  host: process.env.MYSQL_HOST || 'localhost',
  port: Number(process.env.MYSQL_PORT || 3306),
  user: process.env.MYSQL_USER || 'root',
  password: process.env.MYSQL_PASSWORD || '',
  ...(sslConfig ? { ssl: sslConfig } : {}),
}

async function initDatabase() {
  const bootstrap = await mysql.createConnection(dbConfig)
  await bootstrap.query(
    `CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  )
  await bootstrap.end()

  pool = mysql.createPool({
    ...dbConfig,
    database: DB_NAME,
    waitForConnections: true,
    connectionLimit: 10,
    namedPlaceholders: false,
  })

  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(120) NOT NULL,
      email VARCHAR(255) NOT NULL UNIQUE,
      password_hash VARCHAR(255) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `)

  await pool.query(`
    CREATE TABLE IF NOT EXISTS cars (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      title VARCHAR(180) NOT NULL,
      description TEXT,
      car_type VARCHAR(100),
      company VARCHAR(120),
      dealer VARCHAR(120),
      tags TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_cars_user_updated (user_id, updated_at),
      CONSTRAINT fk_cars_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `)

  await pool.query(`
    CREATE TABLE IF NOT EXISTS car_images (
      id INT AUTO_INCREMENT PRIMARY KEY,
      car_id INT NOT NULL,
      file_name VARCHAR(255) NOT NULL,
      original_name VARCHAR(255) NOT NULL,
      mime_type VARCHAR(80) NOT NULL,
      sort_order INT NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_images_car (car_id, sort_order),
      CONSTRAINT fk_images_car FOREIGN KEY (car_id)
        REFERENCES cars(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `)
}

function asyncHandler(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next)
  }
}

function cleanText(value, maxLength = 255) {
  return String(value || '')
    .trim()
    .slice(0, maxLength)
}

function parseTags(value) {
  if (Array.isArray(value)) {
    return normalizeTags(value)
  }

  const raw = cleanText(value, 1000)
  if (!raw) {
    return []
  }

  if (raw.startsWith('[')) {
    try {
      const parsed = JSON.parse(raw)
      return normalizeTags(parsed)
    } catch {
      return normalizeTags(raw.split(','))
    }
  }

  return normalizeTags(raw.split(','))
}

function normalizeTags(tags) {
  const seen = new Set()
  return tags
    .map((tag) => cleanText(tag, 60))
    .filter(Boolean)
    .filter((tag) => {
      const key = tag.toLowerCase()
      if (seen.has(key)) {
        return false
      }
      seen.add(key)
      return true
    })
    .slice(0, 20)
}

function parseStoredTags(tags) {
  if (!tags) {
    return []
  }

  try {
    const parsed = JSON.parse(tags)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function parseIdList(value) {
  if (!value) {
    return []
  }

  let raw

  try {
    raw = Array.isArray(value)
      ? value
      : String(value).startsWith('[')
        ? JSON.parse(value)
        : String(value).split(',')
  } catch {
    return []
  }

  return raw
    .map((id) => Number(id))
    .filter((id) => Number.isInteger(id) && id > 0)
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex')
  const hash = crypto.scryptSync(password, salt, 64).toString('hex')
  return `${salt}:${hash}`
}

function verifyPassword(password, storedHash) {
  const [salt, hash] = String(storedHash).split(':')
  if (!salt || !hash) {
    return false
  }

  const candidate = crypto.scryptSync(password, salt, 64)
  const expected = Buffer.from(hash, 'hex')
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected)
}

function signToken(user) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString(
    'base64url',
  )
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      name: user.name,
      email: user.email,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 7,
    }),
  ).toString('base64url')
  const data = `${header}.${payload}`
  const signature = crypto.createHmac('sha256', TOKEN_SECRET).update(data).digest('base64url')
  return `${data}.${signature}`
}

function verifyToken(token) {
  const [header, payload, signature] = String(token || '').split('.')
  if (!header || !payload || !signature) {
    return null
  }

  const data = `${header}.${payload}`
  const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(data).digest('base64url')
  const expectedBuffer = Buffer.from(expected)
  const signatureBuffer = Buffer.from(signature)

  if (
    expectedBuffer.length !== signatureBuffer.length ||
    !crypto.timingSafeEqual(expectedBuffer, signatureBuffer)
  ) {
    return null
  }

  const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  if (!decoded.exp || decoded.exp < Math.floor(Date.now() / 1000)) {
    return null
  }

  return decoded
}

async function authRequired(req, res, next) {
  const authHeader = req.get('authorization') || ''
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : ''
  const payload = verifyToken(token)

  if (!payload) {
    return res.status(401).json({ message: 'Authentication required.' })
  }

  const [rows] = await pool.query('SELECT id, name, email FROM users WHERE id = ?', [
    payload.sub,
  ])
  if (!rows.length) {
    return res.status(401).json({ message: 'Authentication required.' })
  }

  req.user = rows[0]
  next()
}

const storage = multer.diskStorage({
  destination: uploadDir,
  filename: (_req, file, callback) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.jpg'
    callback(null, `${Date.now()}-${crypto.randomUUID()}${ext}`)
  },
})

const upload = multer({
  storage,
  limits: {
    files: 10,
    fileSize: 5 * 1024 * 1024,
  },
  fileFilter: (_req, file, callback) => {
    if (!file.mimetype?.startsWith('image/')) {
      return callback(new Error('Only image files can be uploaded.'))
    }

    callback(null, true)
  },
})

async function cleanupUploadedFiles(files = []) {
  await Promise.allSettled(files.map((file) => fs.unlink(file.path)))
}

async function deleteImageFiles(images = []) {
  await Promise.allSettled(
    images.map((image) => fs.unlink(path.join(uploadDir, path.basename(image.file_name)))),
  )
}

function imagePayload(image) {
  return {
    id: image.id,
    url: `/uploads/${image.file_name}`,
    originalName: image.original_name,
    mimeType: image.mime_type,
  }
}

function carPayload(car, images = []) {
  return {
    id: car.id,
    title: car.title,
    description: car.description || '',
    carType: car.car_type || '',
    company: car.company || '',
    dealer: car.dealer || '',
    tags: parseStoredTags(car.tags),
    images: images.map(imagePayload),
    imageCount: images.length,
    createdAt: car.created_at,
    updatedAt: car.updated_at,
  }
}

async function loadCarsForUser(userId, search = '') {
  const params = [userId]
  let where = 'WHERE c.user_id = ?'

  if (search) {
    const like = `%${search}%`
    where += `
      AND (
        c.title LIKE ?
        OR c.description LIKE ?
        OR c.car_type LIKE ?
        OR c.company LIKE ?
        OR c.dealer LIKE ?
        OR c.tags LIKE ?
      )
    `
    params.push(like, like, like, like, like, like)
  }

  const [cars] = await pool.query(
    `
      SELECT c.*
      FROM cars c
      ${where}
      ORDER BY c.updated_at DESC, c.id DESC
    `,
    params,
  )

  return attachImages(cars)
}

async function loadCarForUser(userId, carId) {
  const [cars] = await pool.query('SELECT * FROM cars WHERE id = ? AND user_id = ?', [
    carId,
    userId,
  ])

  if (!cars.length) {
    return null
  }

  const [car] = await attachImages(cars)
  return car
}

async function attachImages(cars) {
  if (!cars.length) {
    return []
  }

  const ids = cars.map((car) => car.id)
  const placeholders = ids.map(() => '?').join(',')
  const [images] = await pool.query(
    `
      SELECT *
      FROM car_images
      WHERE car_id IN (${placeholders})
      ORDER BY sort_order ASC, id ASC
    `,
    ids,
  )

  const grouped = new Map()
  images.forEach((image) => {
    const group = grouped.get(image.car_id) || []
    group.push(image)
    grouped.set(image.car_id, group)
  })

  return cars.map((car) => carPayload(car, grouped.get(car.id) || []))
}

async function registerUser(req, res) {
  const name = cleanText(req.body.name, 120)
  const email = cleanText(req.body.email, 255).toLowerCase()
  const password = String(req.body.password || '')

  if (!name || !email || !password) {
    return res.status(400).json({ message: 'Name, email, and password are required.' })
  }

  if (!/^\S+@\S+\.\S+$/.test(email)) {
    return res.status(400).json({ message: 'Enter a valid email address.' })
  }

  if (password.length < 6) {
    return res.status(400).json({ message: 'Password must be at least 6 characters.' })
  }

  try {
    const [result] = await pool.query(
      'INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)',
      [name, email, hashPassword(password)],
    )
    const user = { id: result.insertId, name, email }
    return res.status(201).json({ user, token: signToken(user) })
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'An account already exists for this email.' })
    }
    throw error
  }
}

const app = express()

app.use(
  cors({
    origin: process.env.CLIENT_ORIGIN || true,
    credentials: true,
  }),
)
app.use(express.json())
app.use('/uploads', express.static(uploadDir))

app.get('/api/health', (_req, res) => {
  res.json({ ok: true })
})

app.post('/api/users', asyncHandler(registerUser))
app.post('/api/auth/signup', asyncHandler(registerUser))

app.post(
  '/api/auth/login',
  asyncHandler(async (req, res) => {
    const email = cleanText(req.body.email, 255).toLowerCase()
    const password = String(req.body.password || '')

    const [rows] = await pool.query('SELECT * FROM users WHERE email = ?', [email])
    const user = rows[0]

    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ message: 'Invalid email or password.' })
    }

    const payload = { id: user.id, name: user.name, email: user.email }
    res.json({ user: payload, token: signToken(payload) })
  }),
)

app.get('/api/me', authRequired, (req, res) => {
  res.json({ user: req.user })
})

app.get(
  '/api/products',
  authRequired,
  asyncHandler(async (req, res) => {
    const search = cleanText(req.query.search, 120)
    const cars = await loadCarsForUser(req.user.id, search)
    res.json({ products: cars })
  }),
)

app.post(
  '/api/products',
  authRequired,
  upload.array('images', 10),
  asyncHandler(async (req, res) => {
    const title = cleanText(req.body.title, 180)
    const description = cleanText(req.body.description, 5000)
    const carType = cleanText(req.body.car_type || req.body.carType, 100)
    const company = cleanText(req.body.company, 120)
    const dealer = cleanText(req.body.dealer, 120)
    const tags = parseTags(req.body.tags)
    const files = req.files || []

    if (!title) {
      await cleanupUploadedFiles(files)
      return res.status(400).json({ message: 'Title is required.' })
    }

    const connection = await pool.getConnection()
    try {
      await connection.beginTransaction()
      const [result] = await connection.query(
        `
          INSERT INTO cars (user_id, title, description, car_type, company, dealer, tags)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `,
        [req.user.id, title, description, carType, company, dealer, JSON.stringify(tags)],
      )

      for (const [index, file] of files.entries()) {
        await connection.query(
          `
            INSERT INTO car_images (car_id, file_name, original_name, mime_type, sort_order)
            VALUES (?, ?, ?, ?, ?)
          `,
          [result.insertId, file.filename, file.originalname, file.mimetype, index],
        )
      }

      await connection.commit()
      const car = await loadCarForUser(req.user.id, result.insertId)
      res.status(201).json({ product: car })
    } catch (error) {
      await connection.rollback()
      await cleanupUploadedFiles(files)
      throw error
    } finally {
      connection.release()
    }
  }),
)

app.get(
  '/api/products/:id',
  authRequired,
  asyncHandler(async (req, res) => {
    const car = await loadCarForUser(req.user.id, Number(req.params.id))
    if (!car) {
      return res.status(404).json({ message: 'Car not found.' })
    }

    res.json({ product: car })
  }),
)

app.put(
  '/api/products/:id',
  authRequired,
  upload.array('images', 10),
  asyncHandler(async (req, res) => {
    const carId = Number(req.params.id)
    const existing = await loadCarForUser(req.user.id, carId)
    const files = req.files || []

    if (!existing) {
      await cleanupUploadedFiles(files)
      return res.status(404).json({ message: 'Car not found.' })
    }

    const removeImageIds = parseIdList(req.body.remove_image_ids || req.body.removeImageIds)
    const [imagesToRemove] = removeImageIds.length
      ? await pool.query(
          `
            SELECT *
            FROM car_images
            WHERE car_id = ? AND id IN (${removeImageIds.map(() => '?').join(',')})
          `,
          [carId, ...removeImageIds],
        )
      : [[]]

    if (existing.imageCount - imagesToRemove.length + files.length > 10) {
      await cleanupUploadedFiles(files)
      return res.status(400).json({ message: 'Each car can have up to 10 images.' })
    }

    const title = cleanText(req.body.title, 180)
    const description = cleanText(req.body.description, 5000)
    const carType = cleanText(req.body.car_type || req.body.carType, 100)
    const company = cleanText(req.body.company, 120)
    const dealer = cleanText(req.body.dealer, 120)
    const tags = parseTags(req.body.tags)

    if (!title) {
      await cleanupUploadedFiles(files)
      return res.status(400).json({ message: 'Title is required.' })
    }

    const connection = await pool.getConnection()
    try {
      await connection.beginTransaction()
      await connection.query(
        `
          UPDATE cars
          SET title = ?, description = ?, car_type = ?, company = ?, dealer = ?, tags = ?
          WHERE id = ? AND user_id = ?
        `,
        [
          title,
          description,
          carType,
          company,
          dealer,
          JSON.stringify(tags),
          carId,
          req.user.id,
        ],
      )

      if (imagesToRemove.length) {
        await connection.query(
          `DELETE FROM car_images WHERE car_id = ? AND id IN (${imagesToRemove
            .map(() => '?')
            .join(',')})`,
          [carId, ...imagesToRemove.map((image) => image.id)],
        )
      }

      const [maxRows] = await connection.query(
        'SELECT COALESCE(MAX(sort_order), -1) AS max_sort_order FROM car_images WHERE car_id = ?',
        [carId],
      )
      let sortOrder = Number(maxRows[0].max_sort_order) + 1

      for (const file of files) {
        await connection.query(
          `
            INSERT INTO car_images (car_id, file_name, original_name, mime_type, sort_order)
            VALUES (?, ?, ?, ?, ?)
          `,
          [carId, file.filename, file.originalname, file.mimetype, sortOrder],
        )
        sortOrder += 1
      }

      await connection.commit()
      await deleteImageFiles(imagesToRemove)
      const car = await loadCarForUser(req.user.id, carId)
      res.json({ product: car })
    } catch (error) {
      await connection.rollback()
      await cleanupUploadedFiles(files)
      throw error
    } finally {
      connection.release()
    }
  }),
)

app.delete(
  '/api/products/:id',
  authRequired,
  asyncHandler(async (req, res) => {
    const carId = Number(req.params.id)
    const car = await loadCarForUser(req.user.id, carId)

    if (!car) {
      return res.status(404).json({ message: 'Car not found.' })
    }

    const [images] = await pool.query('SELECT * FROM car_images WHERE car_id = ?', [carId])
    await pool.query('DELETE FROM cars WHERE id = ? AND user_id = ?', [carId, req.user.id])
    await deleteImageFiles(images)
    res.json({ message: 'Car deleted.' })
  }),
)

app.use((error, _req, res, _next) => {
  void _next

  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ message: 'Each image must be 5 MB or smaller.' })
    }

    return res.status(400).json({ message: 'Each car can have up to 10 images.' })
  }

  if (error.message === 'Only image files can be uploaded.') {
    return res.status(400).json({ message: error.message })
  }

  console.error(error)
  res.status(500).json({ message: 'Something went wrong on the server.' })
})

try {
  await initDatabase()
  app.listen(PORT, () => {
    console.log(`API running on http://localhost:${PORT}`)
  })
} catch (error) {
  console.error('Unable to start API server.')
  console.error(error.message)
  process.exit(1)
}
