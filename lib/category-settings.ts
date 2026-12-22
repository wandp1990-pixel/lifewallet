import type { Category } from './types'

export function categoryValues({ name, icon, essentiality, budget_excluded, default_asset_id }: Category) {
  return { name, icon, essentiality, budget_excluded, default_asset_id }
}

// Ignore SQL aliases and list order when comparing the original settings with the database.
export function categorySnapshot(categories: Category[]) {
  return categories.map(c => ({
    id: c.id, order: c.order, visible: c.visible, is_system: c.is_system, ...categoryValues(c),
  })).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}
