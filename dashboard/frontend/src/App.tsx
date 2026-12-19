import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { DummyAuthProvider } from './auth/AuthProvider'
import { AppShell } from './components/AppShell'
import { FaultlineProduct } from './faultline/Product'
import { Landing } from './flow/Landing'
import { Login } from './flow/Login'
import { NewProject } from './flow/NewProject'
import { Overview as ProjectOverview } from './flow/Overview'
import { ProjectLayout } from './flow/ProjectLayout'
import { Projects } from './flow/Projects'
import { Setup } from './flow/Setup'
import { ActivityTab, IncidentsTab, SettingsTab } from './flow/Tabs'
import { NvRoot, RequireAuth } from './flow/ui'
import { IncidentDetail } from './pages/IncidentDetail'
import { Incidents } from './pages/Incidents'
import { Observability } from './pages/Observability'
import { Overview } from './pages/Overview'
import { Placeholder } from './pages/Placeholder'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
})

function unavailable(title: string, description: string) {
  return <Placeholder title={title} description={description} />
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <DummyAuthProvider>
        <BrowserRouter>
          <Routes>
            <Route element={<NvRoot />}>
              <Route path="/" element={<Landing />} />
              <Route path="/login" element={<Login />} />
              <Route element={<RequireAuth />}>
                <Route path="/projects" element={<Projects />} />
                <Route path="/new" element={<NewProject />} />
                <Route path="/p/:id/setup" element={<Setup />} />
                <Route path="/p/:id" element={<ProjectLayout />}>
                  <Route index element={<ProjectOverview />} />
                  <Route path="incidents" element={<IncidentsTab />} />
                  <Route path="activity" element={<ActivityTab />} />
                  <Route path="settings" element={<SettingsTab />} />
                </Route>
              </Route>
            </Route>
            <Route path="/app/*" element={<FaultlineProduct />} />
            <Route element={<AppShell />}>
              <Route path="overview" element={<Overview />} />
              <Route
                path="environments"
                element={unavailable(
                  'Environments',
                  'The backend does not expose environment management endpoints.',
                )}
              />
              <Route
                path="integrations"
                element={unavailable(
                  'Integrations',
                  'The backend does not expose integration configuration endpoints.',
                )}
              />
              <Route path="observability" element={<Observability />} />
              <Route path="incidents" element={<Incidents />} />
              <Route path="incidents/:id" element={<IncidentDetail />} />
              <Route
                path="agent"
                element={unavailable(
                  'AI Agent',
                  'Agent operations are being connected to /state.',
                )}
              />
              <Route
                path="approvals"
                element={unavailable(
                  'Approvals',
                  'Approvals are being connected to /state.',
                )}
              />
              <Route
                path="healing-history"
                element={unavailable(
                  'Healing History',
                  'The backend does not expose historical healing data beyond the current process.',
                )}
              />
              <Route
                path="analytics"
                element={unavailable(
                  'Analytics',
                  'The backend does not expose historical analytics endpoints.',
                )}
              />
              <Route
                path="reports"
                element={unavailable(
                  'Reports',
                  'Reports are being connected to incident detail.',
                )}
              />
              <Route
                path="activity"
                element={unavailable(
                  'Activity Logs',
                  'Activity logs are being connected to /events.',
                )}
              />
              <Route
                path="api"
                element={unavailable(
                  'API & Webhooks',
                  'The backend does not expose API-key or webhook management endpoints.',
                )}
              />
              <Route
                path="docs"
                element={unavailable(
                  'Documentation',
                  'The Agent API documentation is available from the backend docs route.',
                )}
              />
              <Route
                path="settings"
                element={unavailable(
                  'General Settings',
                  'The backend does not expose general settings endpoints.',
                )}
              />
              <Route
                path="agent-policies"
                element={unavailable(
                  'Agent Policies',
                  'Policy rules are being connected to /state.',
                )}
              />
              <Route
                path="notifications"
                element={unavailable(
                  'Notifications',
                  'The backend does not expose notification configuration endpoints.',
                )}
              />
            </Route>
            <Route path="*" element={<FaultlineProduct />} />
          </Routes>
        </BrowserRouter>
      </DummyAuthProvider>
    </QueryClientProvider>
  )
}
