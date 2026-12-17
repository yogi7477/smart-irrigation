import {
  Activity,
  BarChart3,
  Bell,
  BookOpen,
  CalendarClock,
  Droplet,
  FlaskConical,
  Home,
  Info,
  LayoutDashboard,
  Map,
  Power,
  RadioTower,
  Settings,
  SlidersHorizontal,
  Sprout,
} from 'lucide-react';

export const ADMIN_NAV_ITEMS = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/monitor', label: 'Live Monitoring', icon: Activity },
  { to: '/control', label: 'Irrigation Control', icon: Power },
  { to: '/lands', label: 'Farm Lands', icon: Map },
  { to: '/sensors', label: 'Sensor Configuration', icon: SlidersHorizontal },
  { to: '/connectivity', label: 'Device Connectivity', icon: RadioTower },
  { to: '/schedule', label: 'Scheduling', icon: CalendarClock },
  { to: '/analytics', label: 'Analytics & Reports', icon: BarChart3 },
  { to: '/notifications', label: 'Notification Center', icon: Bell },
  { to: '/calibration', label: 'Calibration', icon: FlaskConical },
  { to: '/settings', label: 'General Settings', icon: Settings },
  { to: '/about', label: 'About Project', icon: Info },
];

export const FARMER_NAV_ITEMS = [
  { to: '/farmer', label: 'My Farm', icon: Home, end: true },
  { to: '/farmer/lands', label: 'My Lands', icon: Sprout },
  { to: '/farmer/watering', label: 'Watering', icon: Droplet },
  { to: '/farmer/alerts', label: 'Alerts', icon: Bell },
  { to: '/farmer/help', label: 'Help', icon: BookOpen },
];

export const NAV_ITEMS = [...ADMIN_NAV_ITEMS, ...FARMER_NAV_ITEMS];

const byLabel = (label) => ADMIN_NAV_ITEMS.find((item) => item.label === label);

export const ADMIN_NAV_GROUPS = [
  { label: 'Overview', items: ['Dashboard', 'Live Monitoring', 'Irrigation Control'].map(byLabel) },
  { label: 'Farm', items: ['Farm Lands'].map(byLabel) },
  { label: 'Device', items: ['Sensor Configuration', 'Device Connectivity', 'Scheduling'].map(byLabel) },
  { label: 'Insights', items: ['Analytics & Reports', 'Notification Center', 'Calibration'].map(byLabel) },
  { label: 'System', items: ['General Settings', 'About Project'].map(byLabel) },
];

export const FARMER_NAV_GROUPS = [
  { label: 'My Farm', items: FARMER_NAV_ITEMS.slice(0, 3) },
  { label: 'Updates', items: FARMER_NAV_ITEMS.slice(3) },
];

export function navGroupsForRole(role) {
  return role === 'farmer' ? FARMER_NAV_GROUPS : ADMIN_NAV_GROUPS;
}

function matches(item, pathname) {
  return item.end ? pathname === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`);
}

export function findNavItem(pathname, role) {
  const roleItems = role === 'farmer' ? FARMER_NAV_ITEMS : ADMIN_NAV_ITEMS;
  return (
    roleItems.find((item) => matches(item, pathname)) ||
    NAV_ITEMS.find((item) => matches(item, pathname)) ||
    roleItems[0]
  );
}
