// Centralized API host for frontend to allow easy switching between
// local development and deployed backend (Render).
export const API_HOST = process.env.REACT_APP_API_URL || 'http://localhost:5000';
