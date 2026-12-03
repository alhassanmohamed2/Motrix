const HEADER_FIELDS = {
  referer: 'referer',
  'user-agent': 'userAgent',
  cookie: 'cookie',
  authorization: 'authorization'
}

/**
 * Reads an incoming aria2.addUri JSON-RPC request the way aria2 would and maps it
 * onto the fields of the Add Task dialog.
 * @returns {null|{error: string}|{task: object}} null when the request is not an
 *   addUri the dialog can take over, and must go to aria2 untouched.
 */
export const parseAddUri = (request, secret = '') => {
  if (!request || request.method !== 'aria2.addUri' || !Array.isArray(request.params)) {
    return null
  }

  const params = [...request.params]
  let token = ''
  if (typeof params[0] === 'string' && params[0].startsWith('token:')) {
    token = params.shift().slice('token:'.length)
  }
  // Like aria2: a token is only checked when a secret is configured.
  if (secret && token !== secret) {
    return { error: 'Unauthorized' }
  }

  const [uris, options = {}] = params
  if (!Array.isArray(uris) || !uris[0]) {
    return null
  }

  const task = { uri: uris[0] }
  if (options.out) task.out = options.out
  if (options.dir) task.dir = options.dir
  ;[].concat(options.header || []).forEach((header) => {
    const index = `${header}`.indexOf(':')
    const field = HEADER_FIELDS[`${header}`.slice(0, index).trim().toLowerCase()]
    if (index > 0 && field) {
      task[field] = `${header}`.slice(index + 1).trim()
    }
  })

  return { task }
}
