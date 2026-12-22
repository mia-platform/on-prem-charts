import { info, skip } from '../log.ts'

export type KeycloakConfig = {
  // base url, e.g. https://keycloak.example.com (with /auth on legacy installations)
  url: string
  // the realm of the Console users
  realm: string
  // the realm of the client below
  authRealm: string
  // a client with the client credentials grant and the realm-management
  // view-users role on the users realm
  clientId: string
  clientSecret: string
}

const PAGE_SIZE = 500

async function token(kc: KeycloakConfig): Promise<string> {
  const res = await fetch(`${kc.url}/realms/${encodeURIComponent(kc.authRealm)}/protocol/openid-connect/token`, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: kc.clientId, client_secret: kc.clientSecret }),
  })
  if (!res.ok) throw new Error(`keycloak token request failed: ${res.status} ${await res.text()}`)
  return ((await res.json()) as { access_token: string }).access_token
}

// Reads, through the admin API and only with GETs, the Keycloak user id of each
// email in the realm: it is the sub of the tokens Keycloak issues for the user.
// The users are listed page by page (the admin API leaves out client service
// accounts), and matched by email ignoring case. An email held by several users
// (realms allowing duplicate emails) is ambiguous and left out.
// Returns lowercased email -> Keycloak user id.
export async function readKeycloakSubjects(kc: KeycloakConfig, emails: string[]): Promise<Map<string, string>> {
  const wanted = new Set(emails.map((e) => e.toLowerCase()))
  const headers = { authorization: `Bearer ${await token(kc)}` }
  const ids = new Map<string, string[]>()
  let read = 0
  for (let first = 0; ; first += PAGE_SIZE) {
    const url = `${kc.url}/admin/realms/${encodeURIComponent(kc.realm)}/users?briefRepresentation=true&first=${first}&max=${PAGE_SIZE}`
    const res = await fetch(url, { headers })
    if (!res.ok) throw new Error(`keycloak users request failed: ${res.status} ${await res.text()}`)
    const page = (await res.json()) as { id: string, email?: string }[]
    read += page.length
    for (const u of page) {
      const email = u.email?.toLowerCase()
      if (email && wanted.has(email)) ids.set(email, [...(ids.get(email) ?? []), u.id])
    }
    if (page.length < PAGE_SIZE) break
  }
  info(`read ${read} keycloak users, ${ids.size} matching a Console email`)

  const subjects = new Map<string, string>()
  for (const [email, list] of ids) {
    if (list.length > 1) skip(`user '${email}': ${list.length} keycloak users share the email, subject left to the placeholder`)
    else subjects.set(email, list[0]!)
  }
  return subjects
}
