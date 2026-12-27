import React, { useEffect, useMemo, useState } from 'react'
import { api } from '../api/client'
import { useAuth } from '../context/AuthContext'
import { Select } from './ui/Primitives'
import { ColabProjectSummary } from '../types'

export interface LinkedProjectValue {
  project_id: number | null
  colab_project_slug: string | null
  colab_project_name: string | null
}

export function ProjectLinkSelect({
  customerId,
  value,
  onChange,
  label = 'Attached Project (Optional)',
}: {
  customerId?: string | number | null
  value: LinkedProjectValue
  onChange: (next: LinkedProjectValue) => void
  label?: string
}) {
  const { colabStatus } = useAuth()
  const [localProjects, setLocalProjects] = useState<any[]>([])
  const [colabProjects, setColabProjects] = useState<ColabProjectSummary[]>([])

  useEffect(() => {
    api
      .get('/projects')
      .then((res) => setLocalProjects(res.data.data || []))
      .catch(() => setLocalProjects([]))
  }, [])

  useEffect(() => {
    if (!colabStatus.connected) {
      setColabProjects([])
      return
    }
    api
      .get('/colab/projects')
      .then((res) => setColabProjects(res.data.data || []))
      .catch(() => setColabProjects([]))
  }, [colabStatus.connected])

  const filteredLocal = useMemo(
    () =>
      localProjects.filter(
        (p) => !customerId || !p.customer_id || String(p.customer_id) === String(customerId)
      ),
    [localProjects, customerId]
  )

  const selectedEncoded = value.colab_project_slug
    ? `colab:${value.colab_project_slug}`
    : value.project_id
    ? `local:${value.project_id}`
    : ''

  const colabMissingFromList = Boolean(
    value.colab_project_slug && !colabProjects.some((p) => p.slug === value.colab_project_slug)
  )
  const localMissingFromFiltered = Boolean(
    value.project_id && !filteredLocal.some((p) => Number(p.id) === Number(value.project_id))
  )

  const handleSelect = (encoded: string) => {
    if (!encoded) {
      onChange({ project_id: null, colab_project_slug: null, colab_project_name: null })
      return
    }
    if (encoded.startsWith('colab:')) {
      const slug = encoded.slice(6)
      const found = colabProjects.find((p) => p.slug === slug)
      onChange({
        project_id: null,
        colab_project_slug: slug,
        colab_project_name: found?.name || value.colab_project_name || slug,
      })
      return
    }
    if (encoded.startsWith('local:')) {
      const id = parseInt(encoded.slice(6), 10)
      onChange({
        project_id: Number.isFinite(id) ? id : null,
        colab_project_slug: null,
        colab_project_name: null,
      })
    }
  }

  return (
    <Select label={label} value={selectedEncoded} onChange={(e) => handleSelect(e.target.value)}>
      <option value="">No attached project</option>
      {(colabProjects.length > 0 || colabMissingFromList) && (
        <optgroup label="Hookitup Colab Projects">
          {colabMissingFromList && value.colab_project_slug && (
            <option value={`colab:${value.colab_project_slug}`}>
              {value.colab_project_name || value.colab_project_slug} (saved)
            </option>
          )}
          {colabProjects.map((p) => (
            <option key={`colab:${p.slug}`} value={`colab:${p.slug}`}>
              {p.name}
              {p.businessName ? ` · ${p.businessName}` : ''}
            </option>
          ))}
        </optgroup>
      )}
      {(filteredLocal.length > 0 || localMissingFromFiltered) && (
        <optgroup label={colabStatus.connected ? 'Local Projects' : 'Projects'}>
          {localMissingFromFiltered && value.project_id && (
            <option value={`local:${value.project_id}`}>Local Project #{value.project_id}</option>
          )}
          {filteredLocal.map((p) => (
            <option key={`local:${p.id}`} value={`local:${p.id}`}>
              {p.name}
            </option>
          ))}
        </optgroup>
      )}
    </Select>
  )
}
