import '../ui/index.ts';
import './app.css';
import { createRoot } from 'react-dom/client';
import { createElement } from 'react';
import { App, AppBoundary } from './App.tsx';

createRoot(document.getElementById('root')!).render(createElement(AppBoundary, { children: createElement(App) }));
