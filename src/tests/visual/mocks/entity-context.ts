import { createContext } from 'react'

/** Inert entity context: the chat only reads `entity.id` as a fallback. */
export const EntityContext = createContext<any>(null)
