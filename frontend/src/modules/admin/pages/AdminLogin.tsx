import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { loginWithPassword } from '../../../services/api/auth/adminAuthService';
import { useAuth } from '../../../context/AuthContext';

export default function AdminLogin() {
  const navigate = useNavigate();
  const { login } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [identifierError, setIdentifierError] = useState('');

  const validateIdentifier = (value: string): string => {
    const trimmed = value.trim();
    if (!trimmed) return 'Email or mobile number is required';
    const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
    const digits = trimmed.replace(/\D/g, '');
    const isPhone =
      /^[+\d\s-]+$/.test(trimmed) &&
      (digits.length === 10 || (digits.length === 12 && digits.startsWith('91')));
    if (!isEmail && !isPhone) {
      return 'Enter a valid email address or 10-digit mobile number';
    }
    return '';
  };

  const handleIdentifierChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setIdentifier(val);
    if (val.trim().length > 0 && identifierError) {
      setIdentifierError(validateIdentifier(val));
    } else if (!val.trim()) {
      setIdentifierError('');
    }
    if (error) setError('');
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const idErr = validateIdentifier(identifier);
    if (idErr) {
      setIdentifierError(idErr);
      return;
    }
    if (!password) {
      setError('Password is required');
      return;
    }

    setLoading(true);
    setError('');
    setIdentifierError('');

    try {
      const response = await loginWithPassword(identifier.trim(), password);
      if (response.success && response.data) {
        login(response.data.token, {
          ...response.data.user,
          userType: 'Admin',
        });
        navigate('/admin');
      }
    } catch (err: any) {
      setError(
        err.response?.data?.message || 'Invalid credentials. Please try again.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-rose-50 to-rose-100 flex flex-col items-center justify-center px-4 py-8">
      {/* Back Button */}
      <button
        type="button"
        onClick={() => navigate(-1)}
        className="absolute top-4 left-4 z-10 w-10 h-10 rounded-full bg-white shadow-md flex items-center justify-center hover:bg-neutral-50 transition-colors"
        aria-label="Back"
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path
            d="M15 18L9 12L15 6"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {/* Login Card */}
      <div className="w-full max-w-md bg-white rounded-2xl shadow-xl overflow-hidden">
        {/* Header Section */}
        <div
          className="px-6 py-4 text-center border-b border-rose-600"
          style={{
            backgroundColor: '#e11d48', // rose-600
          }}
        >
          <div className="mb-4">
            <img
              src="/logo.png?v=4"
              alt="Hello Local"
              className="h-20 w-auto mx-auto object-contain drop-shadow-md bg-white/20 p-2 rounded-xl"
            />
          </div>
          <h1 className="text-2xl font-bold text-white mb-1">Admin Login</h1>
          <p className="text-rose-100 text-sm -mt-2">
            Sign in with your email or mobile and password
          </p>
        </div>

        {/* Login Form */}
        <form onSubmit={handleLogin} className="p-6 space-y-4">
          <div>
            <label
              htmlFor="admin-identifier"
              className="block text-sm font-medium text-neutral-700 mb-1.5"
            >
              Email or Mobile Number
            </label>
            <input
              id="admin-identifier"
              type="text"
              autoComplete="username"
              value={identifier}
              onChange={handleIdentifierChange}
              placeholder="admin@hellolocal.com or 9876543210"
              className={`w-full px-3.5 py-2.5 text-sm bg-white border rounded-lg placeholder:text-neutral-400 focus:outline-none focus:ring-2 transition-all ${
                identifierError
                  ? 'border-red-500 focus:border-red-500 focus:ring-red-200'
                  : 'border-neutral-300 focus:border-rose-500 focus:ring-rose-200'
              }`}
              disabled={loading}
            />
            {identifierError && (
              <p className="text-xs text-red-600 mt-1">{identifierError}</p>
            )}
          </div>

          <div>
            <label
              htmlFor="admin-password"
              className="block text-sm font-medium text-neutral-700 mb-1.5"
            >
              Password
            </label>
            <div className="relative">
              <input
                id="admin-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error) setError('');
                }}
                placeholder="Enter your password"
                className="w-full px-3.5 py-2.5 pr-11 text-sm bg-white border border-neutral-300 rounded-lg placeholder:text-neutral-400 focus:outline-none focus:border-rose-500 focus:ring-2 focus:ring-rose-200 transition-all"
                disabled={loading}
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-neutral-500 hover:text-neutral-700 text-xs font-medium"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                tabIndex={-1}
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>

          {error && (
            <div className="text-sm text-red-600 bg-red-50 border border-red-200 p-2.5 rounded-lg">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={!identifier.trim() || !password || loading}
            className={`w-full py-2.5 rounded-lg font-semibold text-sm transition-colors ${
              identifier.trim() && password && !loading
                ? 'bg-rose-600 text-white hover:bg-rose-700 shadow-md'
                : 'bg-neutral-300 text-neutral-500 cursor-not-allowed'
            }`}
          >
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>
      </div>

      {/* Footer Text */}
      <p className="mt-6 text-xs text-neutral-500 text-center max-w-md">
        By continuing, you agree to Hello Local's Terms of Service and Privacy Policy
      </p>
    </div>
  );
}
