import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import './App.css'

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api'
const API_ORIGIN = API_URL.replace(/\/api\/?$/, '')

const emptyProductForm = {
  title: '',
  description: '',
  carType: '',
  company: '',
  dealer: '',
  tags: '',
}

async function apiRequest(path, { method = 'GET', token, body } = {}) {
  const options = {
    method,
    headers: {},
  }

  if (token) {
    options.headers.Authorization = `Bearer ${token}`
  }

  if (body instanceof FormData) {
    options.body = body
  } else if (body) {
    options.headers['Content-Type'] = 'application/json'
    options.body = JSON.stringify(body)
  }

  const response = await fetch(`${API_URL}${path}`, options)
  const data = await response.json().catch(() => ({}))

  if (!response.ok) {
    throw new Error(data.message || 'Request failed.')
  }

  return data
}

function imageUrl(image) {
  if (!image?.url) {
    return ''
  }

  return image.url.startsWith('http') ? image.url : `${API_ORIGIN}${image.url}`
}

function App() {
  const [token, setToken] = useState(() => localStorage.getItem('car_token') || '')
  const [user, setUser] = useState(() => {
    const stored = localStorage.getItem('car_user')
    return stored ? JSON.parse(stored) : null
  })
  const [authMode, setAuthMode] = useState('login')
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '' })
  const [view, setView] = useState('list')
  const [cars, setCars] = useState([])
  const [selectedCar, setSelectedCar] = useState(null)
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState(null)
  const [theme, setTheme] = useState(() => localStorage.getItem('car_theme') || 'dark')
  const noticeTimerRef = useRef(null)

  const showNotice = useCallback((type, text) => {
    setNotice({ type, text })
    window.clearTimeout(noticeTimerRef.current)
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 3600)
  }, [])

  useEffect(() => {
    return () => window.clearTimeout(noticeTimerRef.current)
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('car_theme', theme)
  }, [theme])

  const logout = useCallback(() => {
    localStorage.removeItem('car_token')
    localStorage.removeItem('car_user')
    setToken('')
    setUser(null)
    setCars([])
    setSelectedCar(null)
    setView('list')
  }, [])

  const loadProducts = useCallback(
    async (query = '') => {
      if (!token) {
        return
      }

      setLoading(true)
      try {
        const data = await apiRequest(`/products?search=${encodeURIComponent(query)}`, {
          token,
        })
        setCars(data.products || [])
      } catch (error) {
        showNotice('error', error.message)
      } finally {
        setLoading(false)
      }
    },
    [showNotice, token],
  )

  useEffect(() => {
    if (!token) {
      return
    }

    apiRequest('/me', { token })
      .then((data) => setUser(data.user))
      .catch(() => logout())
  }, [logout, token])

  useEffect(() => {
    if (!token) {
      return
    }

    const timeout = window.setTimeout(() => {
      loadProducts(search)
    }, 240)

    return () => window.clearTimeout(timeout)
  }, [loadProducts, search, token])

  async function handleAuthSubmit(event) {
    event.preventDefault()
    setSaving(true)

    try {
      const endpoint = authMode === 'signup' ? '/auth/signup' : '/auth/login'
      const data = await apiRequest(endpoint, {
        method: 'POST',
        body: authForm,
      })

      localStorage.setItem('car_token', data.token)
      localStorage.setItem('car_user', JSON.stringify(data.user))
      setToken(data.token)
      setUser(data.user)
      setAuthForm({ name: '', email: '', password: '' })
      setView('list')
      showNotice('success', authMode === 'signup' ? 'Account created.' : 'Logged in.')
    } catch (error) {
      showNotice('error', error.message)
    } finally {
      setSaving(false)
    }
  }

  async function openDetails(carId) {
    setLoading(true)
    try {
      const data = await apiRequest(`/products/${carId}`, { token })
      setSelectedCar(data.product)
      setView('detail')
    } catch (error) {
      showNotice('error', error.message)
    } finally {
      setLoading(false)
    }
  }

  async function saveProduct(formData, carId) {
    setSaving(true)
    try {
      const data = await apiRequest(carId ? `/products/${carId}` : '/products', {
        method: carId ? 'PUT' : 'POST',
        token,
        body: formData,
      })

      setSelectedCar(data.product)
      setView('detail')
      await loadProducts(search)
      showNotice('success', carId ? 'Car updated.' : 'Car created.')
    } catch (error) {
      showNotice('error', error.message)
    } finally {
      setSaving(false)
    }
  }

  async function deleteProduct(car) {
    if (!window.confirm(`Delete ${car.title}?`)) {
      return
    }

    setSaving(true)
    try {
      await apiRequest(`/products/${car.id}`, {
        method: 'DELETE',
        token,
      })
      setSelectedCar(null)
      setView('list')
      await loadProducts(search)
      showNotice('success', 'Car deleted.')
    } catch (error) {
      showNotice('error', error.message)
    } finally {
      setSaving(false)
    }
  }

  const dashboardStats = useMemo(() => {
    const companies = new Set(cars.map((car) => car.company).filter(Boolean))
    const imageTotal = cars.reduce(
      (total, car) => total + Number(car.imageCount || car.images?.length || 0),
      0,
    )

    return [
      { label: 'Cars', value: cars.length },
      { label: 'Images', value: imageTotal },
      { label: 'Companies', value: companies.size },
    ]
  }, [cars])

  if (!token || !user) {
    return (
      <main className="auth-shell">
        <AuthPanel
          authMode={authMode}
          form={authForm}
          isSaving={saving}
          notice={notice}
          onChange={setAuthForm}
          onModeChange={setAuthMode}
          onSubmit={handleAuthSubmit}
        />
      </main>
    )
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand-lockup">
          <div className="brand-mark">
            <span></span>
          </div>
          <div>
            <p className="eyebrow">Car Management</p>
            <h1>Your Garage</h1>
          </div>
        </div>
        <div className="topbar-actions">
          <span className="user-pill">{user.name}</span>
          <button
            type="button"
            className="theme-toggle"
            aria-label="Toggle theme"
            onClick={() => setTheme((current) => (current === 'dark' ? 'light' : 'dark'))}
          >
            <span></span>
          </button>
          <button type="button" className="button ghost" onClick={logout}>
            Logout
          </button>
        </div>
      </header>

      {notice && <div className={`notice ${notice.type}`}>{notice.text}</div>}

      {view === 'list' && (
        <ProductList
          cars={cars}
          isLoading={loading}
          search={search}
          stats={dashboardStats}
          onCreate={() => setView('create')}
          onOpen={openDetails}
          onSearch={setSearch}
        />
      )}

      {view === 'create' && (
        <ProductEditor
          isSaving={saving}
          onCancel={() => setView('list')}
          onSubmit={(formData) => saveProduct(formData)}
        />
      )}

      {view === 'detail' && selectedCar && (
        <ProductDetail
          car={selectedCar}
          isSaving={saving}
          onBack={() => setView('list')}
          onDelete={() => deleteProduct(selectedCar)}
          onEdit={() => setView('edit')}
        />
      )}

      {view === 'edit' && selectedCar && (
        <ProductEditor
          car={selectedCar}
          isSaving={saving}
          onCancel={() => setView('detail')}
          onSubmit={(formData) => saveProduct(formData, selectedCar.id)}
        />
      )}
    </main>
  )
}

function AuthPanel({
  authMode,
  form,
  isSaving,
  notice,
  onChange,
  onModeChange,
  onSubmit,
}) {
  const isSignup = authMode === 'signup'

  return (
    <section className="auth-panel">
      <div className="auth-visual">
        <div className="windshield"></div>
        <div className="hood-line"></div>
        <div className="headlights">
          <span></span>
          <span></span>
        </div>
      </div>

      <form className="auth-card" onSubmit={onSubmit}>
        <div>
          <p className="eyebrow">Car Management</p>
          <h1>{isSignup ? 'Create Account' : 'Welcome Back'}</h1>
        </div>

        {notice && <div className={`notice ${notice.type}`}>{notice.text}</div>}

        {isSignup && (
          <label>
            Name
            <input
              required
              autoComplete="name"
              value={form.name}
              onChange={(event) => onChange({ ...form, name: event.target.value })}
            />
          </label>
        )}

        <label>
          Email
          <input
            required
            type="email"
            autoComplete="email"
            value={form.email}
            onChange={(event) => onChange({ ...form, email: event.target.value })}
          />
        </label>

        <label>
          Password
          <input
            required
            minLength="6"
            type="password"
            autoComplete={isSignup ? 'new-password' : 'current-password'}
            value={form.password}
            onChange={(event) => onChange({ ...form, password: event.target.value })}
          />
        </label>

        <button type="submit" className="button primary" disabled={isSaving}>
          {isSaving ? 'Please wait...' : isSignup ? 'Sign Up' : 'Login'}
        </button>

        <button
          type="button"
          className="link-button"
          onClick={() => onModeChange(isSignup ? 'login' : 'signup')}
        >
          {isSignup ? 'Already have an account? Login' : 'New here? Sign up'}
        </button>
      </form>
    </section>
  )
}

function ProductList({ cars, isLoading, search, stats, onCreate, onOpen, onSearch }) {
  const [layoutMode, setLayoutMode] = useState('grid')
  const [sortBy, setSortBy] = useState('recent')

  const quickFilters = useMemo(() => {
    const values = []
    cars.forEach((car) => {
      values.push(car.carType, car.company, car.dealer, ...(car.tags || []))
    })

    return [...new Set(values.filter(Boolean))].slice(0, 7)
  }, [cars])

  const displayCars = useMemo(() => {
    return [...cars].sort((first, second) => {
      if (sortBy === 'title') {
        return first.title.localeCompare(second.title)
      }

      if (sortBy === 'images') {
        return Number(second.imageCount || 0) - Number(first.imageCount || 0)
      }

      return new Date(second.updatedAt || 0) - new Date(first.updatedAt || 0)
    })
  }, [cars, sortBy])

  return (
    <section className="content-section">
      <div className="overview-panel">
        <div className="overview-copy">
          <p className="eyebrow">Inventory</p>
          <h2>Active Garage</h2>
          <span>{search ? `Showing results for "${search}"` : 'Your private car workspace'}</span>
        </div>
        <div className="showroom-visual" aria-hidden="true">
          <span className="showroom-car"></span>
          <span className="showroom-road"></span>
          <span className="showroom-glow"></span>
        </div>
        <div className="stats-grid">
          {stats.map((stat) => (
            <div className="stat-tile" key={stat.label}>
              <span>{stat.label}</span>
              <strong>{stat.value}</strong>
            </div>
          ))}
        </div>
      </div>

      <div className="toolbar">
        <label className="search-field">
          Search
          <span className="search-control">
            <input
              type="search"
              placeholder="Title, description, company, dealer, tags"
              value={search}
              onChange={(event) => onSearch(event.target.value)}
            />
            {search && (
              <button type="button" onClick={() => onSearch('')}>
                Clear
              </button>
            )}
          </span>
        </label>
        <div className="toolbar-actions">
          <label className="sort-field">
            Sort
            <select value={sortBy} onChange={(event) => setSortBy(event.target.value)}>
              <option value="recent">Recent</option>
              <option value="title">Title</option>
              <option value="images">Images</option>
            </select>
          </label>
          <div className="view-toggle" aria-label="Layout">
            <button
              type="button"
              className={layoutMode === 'grid' ? 'active' : ''}
              onClick={() => setLayoutMode('grid')}
            >
              Grid
            </button>
            <button
              type="button"
              className={layoutMode === 'list' ? 'active' : ''}
              onClick={() => setLayoutMode('list')}
            >
              List
            </button>
          </div>
          <button type="button" className="button primary" onClick={onCreate}>
            Add Car
          </button>
        </div>
      </div>

      {quickFilters.length > 0 && (
        <div className="quick-filters">
          <button
            type="button"
            className={!search ? 'active' : ''}
            onClick={() => onSearch('')}
          >
            All
          </button>
          {quickFilters.map((filter) => (
            <button
              type="button"
              className={search === filter ? 'active' : ''}
              key={filter}
              onClick={() => onSearch(filter)}
            >
              {filter}
            </button>
          ))}
        </div>
      )}

      {isLoading && (
        <div className={`product-grid ${layoutMode === 'list' ? 'list-mode' : ''}`}>
          {Array.from({ length: 6 }).map((_, index) => (
            <div className="skeleton-card" key={index}>
              <div></div>
              <span></span>
              <span></span>
              <small></small>
            </div>
          ))}
        </div>
      )}

      {!isLoading && displayCars.length === 0 && (
        <div className="empty-state">
          <div className="empty-illustration">
            <span></span>
          </div>
          <h2>No Cars Found</h2>
          <button type="button" className="button primary" onClick={onCreate}>
            Add Car
          </button>
        </div>
      )}

      {!isLoading && displayCars.length > 0 && (
        <div className={`product-grid ${layoutMode === 'list' ? 'list-mode' : ''}`}>
        {displayCars.map((car, index) => (
          <button
            type="button"
            className="product-card"
            key={car.id}
            onClick={() => onOpen(car.id)}
            style={{ '--card-index': index }}
          >
            <div className="card-media">
              <ImageFrame image={car.images[0]} title={car.title} />
              {car.company && <span className="media-badge">{car.company}</span>}
            </div>
            <div className="product-card-body">
              <div>
                <h2>{car.title}</h2>
                <p>{car.description || 'No description'}</p>
              </div>
              <TagRow car={car} />
              <span className="image-count">{car.imageCount} images</span>
            </div>
          </button>
        ))}
        </div>
      )}
    </section>
  )
}

function ProductDetail({ car, isSaving, onBack, onDelete, onEdit }) {
  const [galleryState, setGalleryState] = useState({
    carId: car.id,
    imageId: car.images[0]?.id || null,
  })
  const activeImageId =
    galleryState.carId === car.id ? galleryState.imageId : car.images[0]?.id || null
  const activeImage =
    car.images.find((image) => image.id === activeImageId) || car.images[0] || null

  return (
    <section className="content-section">
      <div className="detail-header">
        <button type="button" className="button ghost" onClick={onBack}>
          Back
        </button>
        <div className="detail-actions">
          <button type="button" className="button secondary" onClick={onEdit}>
            Edit
          </button>
          <button
            type="button"
            className="button danger"
            disabled={isSaving}
            onClick={onDelete}
          >
            Delete
          </button>
        </div>
      </div>

      <div className="detail-layout">
        <div className="gallery studio-gallery">
          {activeImage ? (
            <div className="focus-frame">
              <img src={imageUrl(activeImage)} alt={car.title} />
              <span>{car.imageCount} photos</span>
            </div>
          ) : (
            <ImageFrame title={car.title} large />
          )}

          {car.images.length > 1 && (
            <div className="thumbnail-strip">
              {car.images.map((image) => (
                <button
                  type="button"
                  className={image.id === activeImage?.id ? 'active' : ''}
                  key={image.id}
                  onClick={() => setGalleryState({ carId: car.id, imageId: image.id })}
                >
                  <img src={imageUrl(image)} alt={car.title} />
                </button>
              ))}
            </div>
          )}
        </div>

        <article className="detail-copy detail-panel">
          <p className="eyebrow">Car Detail</p>
          <h1>{car.title}</h1>
          <p>{car.description || 'No description'}</p>

          <dl className="meta-grid">
            <div>
              <dt>Car Type</dt>
              <dd>{car.carType || 'Not set'}</dd>
            </div>
            <div>
              <dt>Company</dt>
              <dd>{car.company || 'Not set'}</dd>
            </div>
            <div>
              <dt>Dealer</dt>
              <dd>{car.dealer || 'Not set'}</dd>
            </div>
          </dl>

          <TagRow car={car} />
        </article>
      </div>
    </section>
  )
}

function ProductEditor({ car, isSaving, onCancel, onSubmit }) {
  const [form, setForm] = useState(() =>
    car
      ? {
          title: car.title,
          description: car.description,
          carType: car.carType,
          company: car.company,
          dealer: car.dealer,
          tags: car.tags.join(', '),
        }
      : emptyProductForm,
  )
  const [files, setFiles] = useState([])
  const [removeImageIds, setRemoveImageIds] = useState([])
  const [localError, setLocalError] = useState('')
  const [previews, setPreviews] = useState([])
  const previewUrlsRef = useRef([])

  const remainingImages = useMemo(
    () => (car?.images || []).filter((image) => !removeImageIds.includes(image.id)),
    [car, removeImageIds],
  )
  const totalImages = remainingImages.length + files.length

  useEffect(() => {
    return () => {
      previewUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [])

  function replaceFiles(nextFiles) {
    previewUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
    const nextPreviews = nextFiles.map((file) => ({
      name: file.name,
      url: URL.createObjectURL(file),
    }))
    previewUrlsRef.current = nextPreviews.map((preview) => preview.url)
    setFiles(nextFiles)
    setPreviews(nextPreviews)
  }

  function updateField(field, value) {
    setForm((current) => ({ ...current, [field]: value }))
  }

  function handleFileChange(event) {
    const selected = Array.from(event.target.files || [])
    if (remainingImages.length + selected.length > 10) {
      setLocalError('Each car can have up to 10 images.')
      event.target.value = ''
      return
    }

    setLocalError('')
    replaceFiles(selected)
  }

  function toggleRemoveImage(imageId) {
    setRemoveImageIds((current) =>
      current.includes(imageId)
        ? current.filter((id) => id !== imageId)
        : [...current, imageId],
    )
  }

  function removePendingImage(index) {
    replaceFiles(files.filter((_, currentIndex) => currentIndex !== index))
  }

  function submitForm(event) {
    event.preventDefault()

    if (totalImages > 10) {
      setLocalError('Each car can have up to 10 images.')
      return
    }

    const formData = new FormData()
    formData.append('title', form.title)
    formData.append('description', form.description)
    formData.append('car_type', form.carType)
    formData.append('company', form.company)
    formData.append('dealer', form.dealer)
    formData.append('tags', form.tags)
    formData.append('remove_image_ids', JSON.stringify(removeImageIds))
    files.forEach((file) => formData.append('images', file))
    onSubmit(formData)
  }

  return (
    <section className="content-section">
      <div className="detail-header">
        <button type="button" className="button ghost" onClick={onCancel}>
          Back
        </button>
      </div>

      <form className="editor-form" onSubmit={submitForm}>
        <div className="editor-heading">
          <p className="eyebrow">{car ? 'Edit Car' : 'Add Car'}</p>
          <h1>{car ? car.title : 'New Car'}</h1>
        </div>

        {localError && <div className="notice error">{localError}</div>}

        <div className="form-grid">
          <label className="span-two">
            Title
            <input
              required
              maxLength="180"
              value={form.title}
              onChange={(event) => updateField('title', event.target.value)}
            />
          </label>

          <label>
            Car Type
            <input
              placeholder="SUV, Sedan, Hatchback"
              value={form.carType}
              onChange={(event) => updateField('carType', event.target.value)}
            />
          </label>

          <label>
            Company
            <input
              placeholder="Toyota, Honda, BMW"
              value={form.company}
              onChange={(event) => updateField('company', event.target.value)}
            />
          </label>

          <label>
            Dealer
            <input
              placeholder="Dealer name"
              value={form.dealer}
              onChange={(event) => updateField('dealer', event.target.value)}
            />
          </label>

          <label>
            Tags
            <input
              placeholder="automatic, diesel, used"
              value={form.tags}
              onChange={(event) => updateField('tags', event.target.value)}
            />
          </label>

          <label className="span-two">
            Description
            <textarea
              rows="6"
              value={form.description}
              onChange={(event) => updateField('description', event.target.value)}
            />
          </label>

          <label className="span-two">
            Images
            <input type="file" accept="image/*" multiple onChange={handleFileChange} />
          </label>
        </div>

        {(car?.images.length || previews.length) && (
          <div className="image-editor-grid">
            {car?.images.map((image) => {
              const removed = removeImageIds.includes(image.id)
              return (
                <button
                  type="button"
                  className={`editable-image ${removed ? 'removed' : ''}`}
                  key={image.id}
                  onClick={() => toggleRemoveImage(image.id)}
                >
                  <img src={imageUrl(image)} alt={car.title} />
                  <span>{removed ? 'Restore' : 'Remove'}</span>
                </button>
              )
            })}

            {previews.map((preview, index) => (
              <button
                type="button"
                className="editable-image"
                key={preview.url}
                onClick={() => removePendingImage(index)}
              >
                <img src={preview.url} alt={preview.name} />
                <span>Remove</span>
              </button>
            ))}
          </div>
        )}

        <div className="form-actions">
          <span>{totalImages}/10 images</span>
          <button type="button" className="button ghost" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="button primary" disabled={isSaving}>
            {isSaving ? 'Saving...' : 'Save Car'}
          </button>
        </div>
      </form>
    </section>
  )
}

function ImageFrame({ image, title, large = false }) {
  if (image) {
    return <img className="image-frame" src={imageUrl(image)} alt={title} />
  }

  return (
    <div className={`image-placeholder ${large ? 'large' : ''}`} aria-label={title}>
      <span></span>
    </div>
  )
}

function TagRow({ car }) {
  const tags = [
    car.carType,
    car.company,
    car.dealer,
    ...(car.tags || []),
  ].filter(Boolean)

  if (!tags.length) {
    return null
  }

  return (
    <div className="tag-row">
      {tags.map((tag) => (
        <span key={tag}>{tag}</span>
      ))}
    </div>
  )
}

export default App
