import axios from 'axios'

export const api = axios.create({
  baseURL: '/api/v1',
  withCredentials: true,
  headers: {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  },
})

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('cashtrack_token')
  const companyId = localStorage.getItem('cashtrack_company_id')
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  if (companyId) {
    config.headers['company'] = companyId
  }
  return config
})

api.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.response?.status === 401 && !window.location.pathname.startsWith('/login') && !window.location.pathname.includes('/customer')) {
      localStorage.removeItem('cashtrack_token')
      window.location.href = '/login'
    }
    return Promise.reject(err)
  }
)
