// Console documents, as read from MongoDB (live documents only, _id as string)

export type Company = { _id: string, tenantId: string, name?: string, description?: string }
export type Project = { _id: string, projectId?: string, tenantId?: string }
export type User = { _id: string, email?: string, name?: string, username?: string, groups?: string[] }
export type ServiceAccount = { _id: string, clientId: string, name?: string, metadata?: { tenantId?: string } }
export type Role = {
  _id: string
  roleId: string
  name?: string
  description?: string
  permissions?: string[]
  creatorId?: string
}
export type Group = { _id: string, name: string, description?: string, tenantId?: string | null, members?: string[] }
export type Binding = {
  _id: string
  bindingId: string
  subjects?: string[]
  groups?: string[]
  roles?: string[]
  permissions?: string[]
  resource?: { resourceType?: string, resourceId?: string }
}

export type ConsoleData = {
  companies: Company[]
  projects: Project[]
  users: User[]
  serviceAccounts: ServiceAccount[]
  roles: Role[]
  groups: Group[]
  bindings: Binding[]
}
