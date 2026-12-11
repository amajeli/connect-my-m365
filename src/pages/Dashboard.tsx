import React from 'react';
import { Navigate } from "react-router-dom";

/**
 * /dashboard — forwards into the connector's real primary surface.
 *
 * Connect-Me's main functionality lives at /inbox (VITE_POST_LOGIN_ROUTE
 * points there as well). Leaving the template's placeholder account card on
 * this route would mean a buyer who lands on /dashboard sees an empty scaffold
 * instead of what they paid for, so this simply redirects into the app.
 */
export default function Dashboard() {
  return <Navigate to="/inbox" replace />;
}