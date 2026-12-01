import { usePopupFeedback } from './RealtimeToast';

import {
  useEffect,
  useRef,
  useState,
} from 'react';

import {
  useLocation,
  useNavigate,
} from 'react-router-dom';

import {
  addFavorite,
  checkFavorite,
  removeFavorite,
} from '../services/favorite.service';

import {
  useAuthStore,
} from '../stores/auth.store';

import './FavoriteButton.css';

interface FavoriteButtonProps {
  hotelId: string;
}

function getErrorMessage(
  error: unknown,
): string {
  return error instanceof Error
    ? error.message
    : 'Không thể cập nhật yêu thích.';
}

export default function FavoriteButton({
  hotelId,
}: FavoriteButtonProps) {
  const navigate = useNavigate();
  const location = useLocation();

  const user = useAuthStore(
    (state) => state.user,
  );

  const accessToken = useAuthStore(
    (state) => state.accessToken,
  );

  const [
    isFavorite,
    setIsFavorite,
  ] = useState<boolean | null>(null);

  const [
    isLoading,
    setIsLoading,
  ] = useState(false);

  const [
    isUpdating,
    setIsUpdating,
  ] = useState(false);

  const [
    error,
    setError,
  ] = useState<string | null>(null);
  usePopupFeedback(error ?? '');

  // Chặn người dùng bấm liên tục khi
  // request trước chưa hoàn thành.
  const updatingRef =
    useRef(false);

  const sessionRef =
    useRef(accessToken);

  sessionRef.current =
    accessToken;

  const isCustomer =
    user?.role === 'CUSTOMER';

  useEffect(() => {
    const controller =
      new AbortController();

    if (
      !accessToken ||
      !isCustomer
    ) {
      setIsFavorite(null);
      setIsLoading(false);
      setError(null);
      return;
    }

    setIsFavorite(null);
    setIsLoading(true);
    setError(null);

    async function loadFavorite() {
      try {
        const result =
          await checkFavorite(
            hotelId,
            {
              accessToken: accessToken!,
              signal: controller.signal,
            },
          );

        if (
          !controller.signal.aborted
        ) {
          setIsFavorite(result);
        }
      } catch (caughtError: unknown) {
        if (
          !controller.signal.aborted
        ) {
          setError(
            getErrorMessage(
              caughtError,
            ),
          );
        }
      } finally {
        if (
          !controller.signal.aborted
        ) {
          setIsLoading(false);
        }
      }
    }

    void loadFavorite();

    return () => {
      controller.abort();
    };
  }, [
    hotelId,
    accessToken,
    isCustomer,
  ]);

  async function handleClick():
    Promise<void> {
    if (
      !accessToken ||
      !isCustomer
    ) {
      navigate(
        '/login',
        {
          state: {
            from:
              location.pathname +
              location.search,
            message:
              'Vui lòng đăng nhập bằng tài khoản khách hàng để lưu khách sạn yêu thích.',
          },
        },
      );

      return;
    }

    if (
      updatingRef.current ||
      isLoading ||
      isFavorite === null
    ) {
      return;
    }

    updatingRef.current = true;
    setIsUpdating(true);
    setError(null);

    const token =
      accessToken;

    try {
      if (isFavorite) {
        await removeFavorite(
          hotelId,
          {
            accessToken: token,
          },
        );

        if (
          sessionRef.current ===
          token
        ) {
          setIsFavorite(false);
        }
      } else {
        await addFavorite(
          hotelId,
          {
            accessToken: token,
          },
        );

        if (
          sessionRef.current ===
          token
        ) {
          setIsFavorite(true);
        }
      }
    } catch (caughtError: unknown) {
      if (
        sessionRef.current ===
        token
      ) {
        setError(
          getErrorMessage(
            caughtError,
          ),
        );
      }
    } finally {
      updatingRef.current = false;
      setIsUpdating(false);
    }
  }

  // ADMIN và STAFF không sử dụng
  // chức năng yêu thích của khách hàng.
  if (
    user &&
    !isCustomer
  ) {
    return null;
  }

  const active =
    isFavorite === true;

  const disabled =
    isLoading ||
    isUpdating ||
    (
      isCustomer &&
      Boolean(accessToken) &&
      isFavorite === null
    );

  let buttonText =
    active
      ? 'Đã yêu thích'
      : 'Yêu thích';

  if (isLoading) {
    buttonText =
      'Đang tải...';
  } else if (isUpdating) {
    buttonText =
      'Đang cập nhật...';
  } else if (
    error &&
    isFavorite === null
  ) {
    buttonText =
      'Thử lại';
  }

  async function handleRetry() {
    if (
      !accessToken ||
      !isCustomer
    ) {
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const result =
        await checkFavorite(
          hotelId,
          {
            accessToken,
          },
        );

      if (
        sessionRef.current ===
        accessToken
      ) {
        setIsFavorite(
          result,
        );
      }
    } catch (caughtError: unknown) {
      setError(
        getErrorMessage(
          caughtError,
        ),
      );
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <div className="favorite-control">
      <button
        type="button"
        className={
          `favorite-button ${
            active
              ? 'favorite-button--active'
              : ''
          }`
        }
        disabled={
          disabled &&
          !(
            error &&
            isFavorite === null &&
            !isLoading
          )
        }
        aria-pressed={active}
        onClick={() => {
          if (
            error &&
            isFavorite === null &&
            isCustomer &&
            accessToken
          ) {
            void handleRetry();
          } else {
            void handleClick();
          }
        }}
      >
        <svg
          width="19"
          height="19"
          viewBox="0 0 24 24"
          fill={
            active
              ? 'currentColor'
              : 'none'
          }
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path
            d={
              'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 ' +
              '5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8' +
              'L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z'
            }
          />
        </svg>

        <span>
          {buttonText}
        </span>
      </button>

      
    </div>
  );
}