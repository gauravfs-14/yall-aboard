import '@fontsource-variable/overpass/wght.css';
import 'maplibre-gl/dist/maplibre-gl.css';
import './ui/style.css';
import { createRoot } from 'react-dom/client';
import { start } from './app.ts';
import { App } from './ui/App.tsx';

start(document.getElementById('map')!);
createRoot(document.getElementById('ui')!).render(<App />);
