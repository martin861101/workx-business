/** Resolve public link destinations once, using the container's runtime environment. */
export function readDeploymentUrls(source: NodeJS.ProcessEnv) {
  function read(name: string, fallback: string, kind: 'origin' | 'base' | 'callback') {
    const raw = source[name]?.trim() || fallback
    if (!raw) return ''
    let url: URL
    try {
      url = new URL(raw)
    } catch {
      throw new Error(`${name} must be an absolute HTTP(S) URL`)
    }
    if (!/^https?:\/\//i.test(raw) || !['http:', 'https:'].includes(url.protocol) ||
        url.username || url.password || url.hash || (kind !== 'callback' && url.search) ||
        (kind === 'origin' && url.pathname !== '/')) {
      throw new Error(`Invalid ${name} (${kind} URL)`)
    }
    return kind === 'callback' ? url.href : url.href.replace(/\/+$/, '')
  }

  if (source.NODE_ENV === 'production' && !source.APP_URL?.trim()) {
    throw new Error('APP_URL is required in production')
  }
  const app = read('APP_URL', 'http://localhost:8086', 'origin')
  const website = read('PUBLIC_WEBSITE_URL', app, 'base')
  return {
    app_url: app,
    paystack_callback_url: read('PAYSTACK_CALLBACK_URL', app + '/payments/success', 'callback'),
    colab_public_url: read('COLAB_PUBLIC_URL', '', 'base'),
    public_website_url: website,
    legal_base_url: read('LEGAL_BASE_URL', website, 'base'),
  }
}
