import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RegisterPage from '../page';
import { api } from '@/lib/api';

const mockPush = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn() }),
}));

jest.mock('@/lib/api', () => ({
  api: { register: jest.fn() },
}));

beforeAll(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
afterAll(() => (console.error as jest.Mock).mockRestore());

beforeEach(() => {
  jest.clearAllMocks();
  (api.register as jest.Mock).mockRejectedValue(new Error('Registration failed'));
});

// ── Helpers ────────────────────────────────────────────────────────────────

async function advance(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /continue/i }));
}

async function fillStep1(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/organization name/i), 'IIT Kanpur');
  await user.type(screen.getByLabelText(/username/i), 'iitk_admin');
}

async function fillStep2(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/email address/i), 'admin@iitk.ac.in');
  await user.type(screen.getByLabelText(/phone number/i), '+91-9876543210');
}

async function fillStep3(user: ReturnType<typeof userEvent.setup>, captchaAnswer: string) {
  await user.type(screen.getByLabelText(/^password$/i), 'SecurePass@123');
  await user.type(screen.getByLabelText('Confirm password'), 'SecurePass@123');
  await user.type(screen.getByLabelText(/verification/i), captchaAnswer);
}

// ── Tests ──────────────────────────────────────────────────────────────────

describe('RegisterPage stepper (3 steps)', () => {
  it('renders step 1 with org name, username, 3-segment progress bar, and Continue', () => {
    render(<RegisterPage />);
    expect(screen.getByLabelText(/organization name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/username/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /continue/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /back/i })).not.toBeInTheDocument();
    expect(screen.getByText('1 / 3')).toBeInTheDocument();
  });

  it('shows validation errors on step 1 when Continue is clicked with empty fields', async () => {
    const user = userEvent.setup();
    render(<RegisterPage />);
    await advance(user);
    expect(await screen.findByText(/organization name is required/i)).toBeInTheDocument();
    expect(screen.getByText('1 / 3')).toBeInTheDocument();
  });

  it('advances from step 1 to step 2 when fields are valid', async () => {
    const user = userEvent.setup();
    render(<RegisterPage />);
    await fillStep1(user);
    await advance(user);
    expect(await screen.findByLabelText(/email address/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/phone number/i)).toBeInTheDocument();
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /back/i })).toBeInTheDocument();
  });

  it('Back button returns to the previous step', async () => {
    const user = userEvent.setup();
    render(<RegisterPage />);
    await fillStep1(user);
    await advance(user);
    await screen.findByLabelText(/email address/i);
    await user.click(screen.getByRole('button', { name: /back/i }));
    expect(await screen.findByLabelText(/organization name/i)).toBeInTheDocument();
    expect(screen.getByText('1 / 3')).toBeInTheDocument();
  });

  it('advances to step 3 (password + captcha) from step 2', async () => {
    const user = userEvent.setup();
    render(<RegisterPage />);
    await fillStep1(user);
    await advance(user);
    await screen.findByLabelText(/email address/i);
    await fillStep2(user);
    await advance(user);
    expect(await screen.findByLabelText(/^password$/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Confirm password')).toBeInTheDocument();
    expect(screen.getByLabelText(/verification/i)).toBeInTheDocument();
    expect(screen.getByText('3 / 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /create account/i })).toBeInTheDocument();
  });

  it('renders the CAPTCHA challenge question on step 3', async () => {
    const user = userEvent.setup();
    render(<RegisterPage />);
    await fillStep1(user);
    await advance(user);
    await screen.findByLabelText(/email address/i);
    await fillStep2(user);
    await advance(user);
    await screen.findByLabelText(/verification/i);
    // The challenge box shows "X op Y = ?"
    expect(screen.getByText(/= \?/)).toBeInTheDocument();
  });

  it('renders the captcha refresh button on step 3', async () => {
    const user = userEvent.setup();
    render(<RegisterPage />);
    await fillStep1(user);
    await advance(user);
    await screen.findByLabelText(/email address/i);
    await fillStep2(user);
    await advance(user);
    await screen.findByLabelText(/verification/i);
    expect(screen.getByRole('button', { name: /refresh captcha/i })).toBeInTheDocument();
  });

  it('shows error when captcha is left empty on submit', async () => {
    const user = userEvent.setup();
    render(<RegisterPage />);
    await fillStep1(user);
    await advance(user);
    await screen.findByLabelText(/email address/i);
    await fillStep2(user);
    await advance(user);
    await screen.findByLabelText(/^password$/i);
    await user.type(screen.getByLabelText(/^password$/i), 'SecurePass@123');
    await user.type(screen.getByLabelText('Confirm password'), 'SecurePass@123');
    // do NOT fill captcha
    await user.click(screen.getByRole('button', { name: /create account/i }));
    expect(await screen.findByText(/please solve the verification/i)).toBeInTheDocument();
    expect(api.register).not.toHaveBeenCalled();
  });

  it('shows error when captcha answer is wrong', async () => {
    const user = userEvent.setup();
    render(<RegisterPage />);
    await fillStep1(user);
    await advance(user);
    await screen.findByLabelText(/email address/i);
    await fillStep2(user);
    await advance(user);
    await screen.findByLabelText(/^password$/i);
    await user.type(screen.getByLabelText(/^password$/i), 'SecurePass@123');
    await user.type(screen.getByLabelText('Confirm password'), 'SecurePass@123');
    await user.type(screen.getByLabelText(/verification/i), '9999'); // wrong answer
    await user.click(screen.getByRole('button', { name: /create account/i }));
    expect(await screen.findByText(/incorrect answer/i)).toBeInTheDocument();
    expect(api.register).not.toHaveBeenCalled();
  });

  it('shows password mismatch error on step 3', async () => {
    const user = userEvent.setup();
    render(<RegisterPage />);
    await fillStep1(user);
    await advance(user);
    await screen.findByLabelText(/email address/i);
    await fillStep2(user);
    await advance(user);
    await screen.findByLabelText(/^password$/i);
    await user.type(screen.getByLabelText(/^password$/i), 'SecurePass@123');
    await user.type(screen.getByLabelText('Confirm password'), 'DifferentPass@123');
    await user.click(screen.getByRole('button', { name: /create account/i }));
    expect(await screen.findByText(/passwords do not match/i)).toBeInTheDocument();
  });

  it('calls api.register and redirects on correct captcha + valid fields', async () => {
    (api.register as jest.Mock).mockResolvedValueOnce({
      user: { id: 'u1', email: 'admin@iitk.ac.in', role: 'admin' },
    });

    const user = userEvent.setup();
    render(<RegisterPage />);
    await fillStep1(user);
    await advance(user);
    await screen.findByLabelText(/email address/i);
    await fillStep2(user);
    await advance(user);
    await screen.findByLabelText(/^password$/i);

    // Read the challenge from the DOM and compute the answer
    const challengeEl = screen.getByText(/= \?/);
    const challengeText = challengeEl.textContent ?? '';
    const match = challengeText.match(/(\d+)\s*([+\-×])\s*(\d+)/);
    let answer = 0;
    if (match) {
      const [, a, op, b] = match;
      if (op === '+') answer = Number(a) + Number(b);
      else if (op === '-') answer = Number(a) - Number(b);
      else answer = Number(a) * Number(b);
    }

    await fillStep3(user, String(answer));
    await user.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() =>
      expect(api.register).toHaveBeenCalledWith(
        expect.objectContaining({
          org_name: 'IIT Kanpur',
          username: 'iitk_admin',
          email: 'admin@iitk.ac.in',
          phone: '+91-9876543210',
          password: 'SecurePass@123',
        }),
      ),
    );
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/dashboard'));
  });

  it('shows server error below the form when api.register fails', async () => {
    (api.register as jest.Mock).mockRejectedValueOnce(
      new Error('Email or username already registered'),
    );

    const user = userEvent.setup();
    render(<RegisterPage />);
    await fillStep1(user);
    await advance(user);
    await screen.findByLabelText(/email address/i);
    await fillStep2(user);
    await advance(user);
    await screen.findByLabelText(/^password$/i);

    const challengeEl = screen.getByText(/= \?/);
    const challengeText = challengeEl.textContent ?? '';
    const match = challengeText.match(/(\d+)\s*([+\-×])\s*(\d+)/);
    let answer = 0;
    if (match) {
      const [, a, op, b] = match;
      if (op === '+') answer = Number(a) + Number(b);
      else if (op === '-') answer = Number(a) - Number(b);
      else answer = Number(a) * Number(b);
    }

    await fillStep3(user, String(answer));
    await user.click(screen.getByRole('button', { name: /create account/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /email or username already registered/i,
    );
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('disables Create account button while loading', async () => {
    (api.register as jest.Mock).mockImplementation(() => new Promise(() => {}));

    const user = userEvent.setup();
    render(<RegisterPage />);
    await fillStep1(user);
    await advance(user);
    await screen.findByLabelText(/email address/i);
    await fillStep2(user);
    await advance(user);
    await screen.findByLabelText(/^password$/i);

    const challengeEl = screen.getByText(/= \?/);
    const challengeText = challengeEl.textContent ?? '';
    const match = challengeText.match(/(\d+)\s*([+\-×])\s*(\d+)/);
    let answer = 0;
    if (match) {
      const [, a, op, b] = match;
      if (op === '+') answer = Number(a) + Number(b);
      else if (op === '-') answer = Number(a) - Number(b);
      else answer = Number(a) * Number(b);
    }

    await fillStep3(user, String(answer));
    const btn = screen.getByRole('button', { name: /create account/i });
    await user.click(btn);
    expect(btn).toBeDisabled();
  });
});
