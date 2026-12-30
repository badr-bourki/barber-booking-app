import Booking from './pages/Booking';
import Cancel from './pages/Cancel';
import Admin from './pages/Admin';

export default function App() {
  const path = window.location.pathname;
  if (path.startsWith('/admin')) return <Admin />;
  if (path.startsWith('/cancel')) return <Cancel />;
  return <Booking />;
}
