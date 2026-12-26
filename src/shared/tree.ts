import type { ApiRequest, Auth, Collection, CollectionItem, Folder } from './types'

export interface Located {
  collection: Collection
  item: CollectionItem
  /** Folders from the collection root down to the item. */
  parents: Folder[]
  siblings: CollectionItem[]
}

export function locate(collections: Collection[], id: string): Located | undefined {
  const search = (collection: Collection, items: CollectionItem[], parents: Folder[]): Located | undefined => {
    for (const item of items) {
      if (item.id === id) return { collection, item, parents, siblings: items }
      if (item.type === 'folder') {
        const found = search(collection, item.items, [...parents, item])
        if (found) return found
      }
    }
    return undefined
  }
  for (const collection of collections) {
    const found = search(collection, collection.items, [])
    if (found) return found
  }
  return undefined
}

/** Walks up from the item to the first auth that is not "inherit". */
export function effectiveAuth({ collection, item, parents }: Located): Auth {
  const chain = [item.auth, ...parents.map((p) => p.auth).reverse(), collection.auth]
  return chain.find((auth) => auth.type !== 'inherit') ?? { type: 'none' }
}

export function listRequests(collections: Collection[]): { request: ApiRequest; path: string }[] {
  const out: { request: ApiRequest; path: string }[] = []
  const walk = (items: CollectionItem[], path: string): void => {
    for (const item of items) {
      if (item.type === 'request') out.push({ request: item, path })
      else walk(item.items, `${path} / ${item.name}`)
    }
  }
  for (const c of collections) walk(c.items, c.name)
  return out
}
