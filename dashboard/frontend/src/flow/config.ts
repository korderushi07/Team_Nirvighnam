import { useQuery } from '@tanstack/react-query'

export type ServiceLinks = {
  shop_url: string
  chaos_url: string
  tz: string
}

const fallback: ServiceLinks = {
  shop_url: 'http://localhost:8000',
  chaos_url: 'http://localhost:8200',
  tz: 'Asia/Kolkata',
}

/** Public URLs of the demo shop and chaos console, served by dashboard/server.py at /config. */
export function useServiceLinks(): ServiceLinks {
  const query = useQuery({
    queryKey: ['flow', 'config'],
    staleTime: Infinity,
    retry: false,
    queryFn: async (): Promise<ServiceLinks> => {
      try {
        const response = await fetch('/config')
        const data: unknown = await response.json()
        if (typeof data === 'object' && data !== null) {
          return { ...fallback, ...(data as Partial<ServiceLinks>) }
        }
      } catch {
        /* dev server has no /config */
      }
      return fallback
    },
  })
  return query.data ?? fallback
}
