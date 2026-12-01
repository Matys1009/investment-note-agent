import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Routes, Route, useLocation } from 'react-router-dom';
import { LandingPage } from './pages/LandingPage';
import { NotesPage } from './pages/NotesPage';
import { NoteDetailPage } from './pages/NoteDetailPage';
import { NoteEditPage } from './pages/NoteEditPage';
import { NotesSearchPage } from './pages/NotesSearchPage';
import { CalendarPage } from './pages/CalendarPage';
import { MemoryPage } from './pages/MemoryPage';
import { TimelinePage } from './pages/TimelinePage';
import { NoteSelectPage } from './pages/NoteSelectPage';
import { AssistantPage } from './pages/AssistantPage';
import { SystemConfigPage } from './pages/SystemConfigPage';
import { routes } from './routes';
import { useMobileViewportHeight } from './utils/mobile-viewport';
import { preloadRoleAvatars } from './utils/role-avatars';
import './styles.css';

preloadRoleAvatars();

function MobileViewportSync() {
  useMobileViewportHeight(true);
  return null;
}

function AppRoutes() {
  const location = useLocation();
  const assistantActive = location.pathname === routes.assistant;
  const notesActive = location.pathname === routes.notes;
  const noteSearchActive = location.pathname === routes.noteSearch;
  const assistantSourcePathRef = React.useRef<string>(routes.notes);
  if (!assistantActive && (notesActive || noteSearchActive)) {
    assistantSourcePathRef.current = location.pathname;
  }
  const keepNotesMounted = notesActive
    || (assistantActive && assistantSourcePathRef.current === routes.notes);
  const keepNoteSearchMounted = noteSearchActive
    || (assistantActive && assistantSourcePathRef.current === routes.noteSearch);

  return (
    <>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/notes" element={null} />
        <Route path="/assistant" element={null} />
        <Route path={routes.system} element={<Navigate to={routes.systemConfig} replace />} />
        <Route path={routes.systemVersions} element={<SystemConfigPage />} />
        <Route path={routes.systemConfig} element={<SystemConfigPage />} />
        <Route path={routes.topicResearch} element={<Navigate to={routes.notes} replace />} />
        <Route path="/notes/new" element={<NoteEditPage />} />
        <Route path="/notes/search" element={null} />
        <Route path={routes.noteCalendar} element={<CalendarPage />} />
        <Route path={routes.noteMemory} element={<MemoryPage />} />
        <Route path={routes.noteTimeline} element={<TimelinePage />} />
        <Route path="/notes/select" element={<NoteSelectPage />} />
        <Route path="/notes/:id" element={<NoteDetailPage />} />
        <Route path="/notes/:id/edit" element={<NoteEditPage />} />
      </Routes>
      {keepNotesMounted && (
        <NotesPage active={notesActive} />
      )}
      {keepNoteSearchMounted && <NotesSearchPage active={noteSearchActive} />}
      <AssistantPage active={assistantActive} />
    </>
  );
}

function App() {
  return (
    <BrowserRouter>
      <MobileViewportSync />
      <AppRoutes />
    </BrowserRouter>
  );
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
