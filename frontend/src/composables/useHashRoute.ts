import { onMounted, onUnmounted, ref } from 'vue'
type Route =
  | 'login'
  | 'register'
  | 'forgot-password'
  | 'reset-password'
  | 'overview'
  | 'reveal'
  | 'admin-rankings'
  | 'rankings'
  | 'responses'
  | 'stats'
  | 'winners'
  | 'profile'
  | 'edit-profile'
  | 'events'
  | 'past-events'
  | 'manage-events'
  | 'manage-users'
  | 'admin-events'
  | 'vote'
export function readRoute(hash = location.hash): Route {
  if (/^#\/reveal\/[^/]+$/.test(hash)) return 'reveal'
  if (hash === '#/winners' || /^#\/winners\/editions\/[^/]+$/.test(hash)) return 'winners'
  if (hash === '#/forgot-password') return 'forgot-password'
  if (hash.startsWith('#/reset-password?')) return 'reset-password'
  if (hash === '#/overview' || hash === '#/') return 'overview'
  if (hash === '#/responses' || /^#\/responses\/events\/[^/]+$/.test(hash)) return 'responses'
  if (/^#\/stats(?:\/rankings|\/users\/[a-f\d]{24})?(\?edition=(global|[a-f\d]{24}))?$/i.test(hash))
    return 'stats'
  if (/^#\/events\/[^/]+\/vote$/.test(hash)) return 'vote'
  if (/^#\/rankings\/editions\/[^/]+$/.test(hash)) return 'rankings'
  if (hash === '#/rankings' || /^#\/rankings\/events\/[^/]+$/.test(hash)) return 'rankings'
  if (hash === '#/profile/edit') return 'edit-profile'
  if (hash === '#/events') return 'events'
  if (hash === '#/events/past') return 'past-events'
  if (hash === '#/events/manage' || /^#\/events\/manage\/[^/]+$/.test(hash)) return 'manage-events'
  if (hash === '#/admin/rankings') return 'admin-rankings'
  if (hash === '#/admin/events') return 'admin-events'
  if (hash === '#/admin/users') return 'manage-users'
  if (hash === '#/register') return 'register'
  if (hash === '#/profile') return 'profile'
  return 'login'
}
export function useHashRoute() {
  const route = ref<Route>(readRoute())
  function syncRoute() {
    route.value = readRoute()
  }
  onMounted(() => window.addEventListener('hashchange', syncRoute))
  onUnmounted(() => window.removeEventListener('hashchange', syncRoute))
  return route
}
