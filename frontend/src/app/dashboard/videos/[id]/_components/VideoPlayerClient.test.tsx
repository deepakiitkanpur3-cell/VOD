import { render, screen } from '@testing-library/react';
import VideoPlayerClient from './VideoPlayerClient';
import { Video } from '@/lib/api';

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), refresh: jest.fn() }),
}));

const base: Video = {
  id: '550e8400-e29b-41d4-a716-446655440000',
  title: 'Intro to Algorithms',
  course: 'CS101',
  department: 'Computer Science',
  description: 'First lecture',
  language: 'English',
  status: 'pending',
  file_path: null,
  file_size_bytes: null,
  original_filename: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

describe('VideoPlayerClient', () => {
  it('renders <video> element and player region when status is ready', () => {
    render(<VideoPlayerClient video={{ ...base, status: 'ready' }} streamToken="test-token" />);
    expect(screen.getByRole('region', { name: /video player/i })).toBeInTheDocument();
    expect(document.querySelector('video')).toBeInTheDocument();
  });

  it('shows the video title when status is ready', () => {
    render(<VideoPlayerClient video={{ ...base, status: 'ready' }} streamToken="test-token" />);
    expect(screen.getByRole('heading', { name: /intro to algorithms/i })).toBeInTheDocument();
  });

  it('shows transcoding UI (no <video>) when status is transcoding', () => {
    render(<VideoPlayerClient video={{ ...base, status: 'transcoding' }} />);
    expect(screen.getByText(/transcoding in progress/i)).toBeInTheDocument();
    expect(document.querySelector('video')).not.toBeInTheDocument();
  });

  it('shows error UI (no <video>) when status is error', () => {
    render(<VideoPlayerClient video={{ ...base, status: 'error' }} />);
    expect(screen.getByText(/transcoding failed/i)).toBeInTheDocument();
    expect(document.querySelector('video')).not.toBeInTheDocument();
  });

  it('shows pending UI (no <video>) when status is pending', () => {
    render(<VideoPlayerClient video={{ ...base, status: 'pending' }} />);
    expect(screen.getByText(/awaiting file upload/i)).toBeInTheDocument();
    expect(document.querySelector('video')).not.toBeInTheDocument();
  });

  it('does not render a <video> element when status is transcoding', () => {
    render(<VideoPlayerClient video={{ ...base, status: 'transcoding' }} />);
    expect(document.querySelector('video')).toBeNull();
  });

  it('shows description when provided (status = ready)', () => {
    render(<VideoPlayerClient video={{ ...base, status: 'ready', description: 'First lecture' }} streamToken="test-token" />);
    expect(screen.getByText('First lecture')).toBeInTheDocument();
  });

  it('shows course and department metadata when status is ready', () => {
    render(<VideoPlayerClient video={{ ...base, status: 'ready' }} streamToken="test-token" />);
    expect(screen.getByText(/cs101/i)).toBeInTheDocument();
    expect(screen.getByText(/computer science/i)).toBeInTheDocument();
  });
});
