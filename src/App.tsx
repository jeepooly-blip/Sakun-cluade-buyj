import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { Layout } from './components/Layout';
import { HomePage } from './pages/HomePage';
import { ChatPage } from './pages/ChatPage';
import { MoodPage } from './pages/MoodPage';
import { ToolsPage } from './pages/ToolsPage';
import { WellnessPage } from './pages/WellnessPage';
import { InfoPage } from './pages/InfoPage';
import { DatabasePage } from './pages/DatabasePage';
import { HelpPage } from './pages/HelpPage';
import { AuthProvider } from './AuthProvider';
import { NotificationManager } from './components/NotificationManager';
import { ErrorBoundary } from './components/ErrorBoundary';

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <NotificationManager />
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<Layout />}>
              <Route index element={<HomePage />} />
              <Route
                path="chat"
                element={
                  <ErrorBoundary>
                    <ChatPage />
                  </ErrorBoundary>
                }
              />
              <Route path="mood" element={<MoodPage />} />
              <Route path="tools" element={<ToolsPage />} />
              <Route path="wellness" element={<WellnessPage />} />
              <Route path="info" element={<InfoPage />} />
              <Route path="conditions" element={<DatabasePage />} />
              <Route path="help" element={<HelpPage />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ErrorBoundary>
  );
}
