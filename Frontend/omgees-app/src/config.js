// Centralized API configuration for frontend
// Automatically switches between localhost (dev) and Render (production)

export const API_HOST = process.env.NEXT_PUBLIC_API_HOST || 'https://omgeees-deployment.onrender.com';

// Helper to build full API URLs
export const getApiUrl = (endpoint) => {
  return `${API_HOST}${endpoint.startsWith('/') ? endpoint : '/' + endpoint}`;
};
