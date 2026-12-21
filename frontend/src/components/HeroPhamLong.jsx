import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Swiper, SwiperSlide } from 'swiper/react';
import { Autoplay, Pagination } from 'swiper/modules';
import 'swiper/css';
import 'swiper/css/pagination';
import {
  FiArrowRight,
  FiArrowUpRight,
  FiCreditCard,
  FiGift,
  FiGrid,
  FiShield,
  FiZap,
} from 'react-icons/fi';
import LazyImage from './LazyImage';
import { useAuthStore } from '../store/authStore';
import { getResponsiveImageUrl } from '../utils/api';
import { toYoutubeEmbedUrl } from '../utils/banner';
import '../styles/heroPhamLong.css';

const FLOW_STEPS = [
  { label: 'Chọn acc', index: '1' },
  { label: 'Thanh toán', index: '2' },
  { label: 'Nhận acc', index: '✓' },
];

const SERVICE_CARDS = [
  {
    Icon: FiGrid,
    to: '/shop',
    title: 'Tài khoản FO4',
    description: 'Acc có sẵn, chọn theo GTDH, BP hoặc team color',
    tag: 'Giao tự động 24/7',
  },
  {
    Icon: FiCreditCard,
    to: '/profile?view=deposit',
    title: 'Nạp tiền tự động',
    description: 'Nạp số dư, mua acc ngay trên hệ thống',
    tag: 'Nhận acc ngay',
  },
  {
    Icon: FiGift,
    to: '/spin',
    title: 'Vòng quay may mắn',
    description: 'Thêm lượt quay và nhận phần thưởng mỗi ngày',
    tag: 'Quay ngay',
  },
  {
    Icon: FiShield,
    to: '/account-security',
    title: 'Hướng dẫn & bảo mật',
    description: 'Quy trình mua acc và cách bảo vệ tài khoản',
    tag: 'An toàn',
  },
];

const getEmbedUrl = (slide) =>
  slide?.type === 'youtube' ? toYoutubeEmbedUrl(slide.youtubeUrl) : null;

const HeroPhamLong = ({ sliders, loading = false }) => {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);

  // Dùng đúng dữ liệu slider mà admin đang quản lý ở trang Sliders.
  // Không tạo thêm API hay bản sao dữ liệu.
  const slides = useMemo(() => {
    const list = (Array.isArray(sliders?.leftSliders) ? sliders.leftSliders : []).filter(
      (slide) => slide?.image || getEmbedUrl(slide)
    );

    const right = sliders?.rightBanner;
    if (right && (right.image || getEmbedUrl(right))) {
      list.push(right);
    }

    return list;
  }, [sliders]);

  const openRegisterDrawer = () => {
    window.dispatchEvent(
      new CustomEvent('openAuthDrawer', { detail: { view: 'register' } })
    );
  };

  const renderSlide = (slide, index) => {
    const embedUrl = getEmbedUrl(slide);
    const media = embedUrl ? (
      <iframe
        src={`${embedUrl}${embedUrl.includes('?') ? '&' : '?'}autoplay=0`}
        title={slide.title || 'Video banner'}
        className="pl-hero-slide-video"
        allow="accelerometer; encrypted-media; gyroscope; picture-in-picture"
        allowFullScreen
      />
    ) : slide.image ? (
      <LazyImage
        src={slide.image}
        alt={slide.title || 'Banner cửa hàng'}
        className="pl-hero-slide-image"
        eager
        fetchpriority={index === 0 ? 'high' : undefined}
        srcSet={getResponsiveImageUrl(slide.image, [640, 1280, 1920])}
        sizes="(max-width: 767px) 100vw, 45vw"
        objectFit="contain-full"
        imgStyle={{ width: '100%', height: '100%' }}
      />
    ) : (
      <div className="pl-hero-slide-empty" />
    );

    return slide.link && !embedUrl ? (
      <a
        href={slide.link}
        target="_blank"
        rel="noopener noreferrer"
        className="pl-hero-slide-link"
      >
        {media}
      </a>
    ) : (
      media
    );
  };

  return (
    <section className="pl-hero" aria-labelledby="pl-hero-title">
      <div className="pl-hero-bg" aria-hidden="true">
        <span className="pl-hero-orb pl-hero-orb--a" />
        <span className="pl-hero-orb pl-hero-orb--b" />
        <span className="pl-hero-grid" />
      </div>

      <div className="container-custom pl-hero-container">
        <div className="pl-hero-main">
          <div className="pl-hero-copy">
            <span className="pl-hero-eyebrow">
              <span className="pl-hero-live-dot" aria-hidden="true" />
              Shop tự động 24/7 · Nhận acc ngay sau khi thanh toán
            </span>

            <h1 id="pl-hero-title" className="pl-hero-title">
              <span>Mua acc FC Online</span>
              <span className="pl-hero-highlight">uy tín · giao ngay</span>
            </h1>

            <p className="pl-hero-description">
              Hàng trăm tài khoản có sẵn, chọn theo GTDH, BP hoặc team color.
              Thanh toán bằng số dư, hệ thống trả tài khoản và mật khẩu ngay lập tức.
            </p>

            <div className="pl-hero-cta">
              <Link to="/shop" className="pl-hero-btn pl-hero-btn--primary">
                <span>Xem gian hàng</span>
                <FiArrowRight aria-hidden="true" />
              </Link>

              {isAuthenticated ? (
                <Link to="/profile?view=deposit" className="pl-hero-btn pl-hero-btn--ghost">
                  Nạp tiền ngay
                </Link>
              ) : (
                <button
                  type="button"
                  className="pl-hero-btn pl-hero-btn--ghost"
                  onClick={openRegisterDrawer}
                >
                  Đăng ký ngay
                </button>
              )}
            </div>

            <div className="pl-hero-flow">
              <div className="pl-hero-flow-head">
                <span className="pl-hero-flow-icon" aria-hidden="true">
                  <FiZap />
                </span>
                <span className="pl-hero-flow-heading">
                  <small>Giao acc tự động</small>
                  <strong>Nhận acc ngay</strong>
                </span>
              </div>

              <div className="pl-hero-steps">
                <span className="pl-hero-flow-bar" aria-hidden="true" />
                {FLOW_STEPS.map((step) => (
                  <span className="pl-hero-step" key={step.label}>
                    <span className="pl-hero-step-index" aria-hidden="true">
                      {step.index}
                    </span>
                    <span>{step.label}</span>
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="pl-hero-visual" role="region" aria-label="Banner cửa hàng">
            {slides.length > 0 ? (
              <Swiper
                modules={[Autoplay, Pagination]}
                autoplay={{ delay: 4000, disableOnInteraction: false }}
                pagination={{ clickable: true }}
                loop={slides.length > 1}
                className="pl-hero-slider [&_.swiper-pagination-bullet-active]:!bg-[#d9f54a] [&_.swiper-pagination-bullet]:!bg-white/60"
              >
                {slides.map((slide, index) => (
                  <SwiperSlide key={slide._id || `slide-${index}`} className="!h-full">
                    <div className="pl-hero-slide">{renderSlide(slide, index)}</div>
                  </SwiperSlide>
                ))}
              </Swiper>
            ) : (
              <div className="pl-hero-visual-empty">
                {loading ? 'Đang tải banner...' : 'Chưa có ảnh banner. Thêm ảnh trong trang quản trị.'}
              </div>
            )}
          </div>
        </div>

        <div className="pl-hero-services">
          {SERVICE_CARDS.map(({ Icon, to, title, description, tag }) => (
            <Link to={to} className="pl-hero-service-card" key={title}>
              <span className="pl-hero-service-icon" aria-hidden="true">
                <Icon />
              </span>
              <span className="pl-hero-service-body">
                <span className="pl-hero-service-title">{title}</span>
                <span className="pl-hero-service-description">{description}</span>
                <span className="pl-hero-service-tag">{tag}</span>
              </span>
              <FiArrowUpRight className="pl-hero-service-arrow" aria-hidden="true" />
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
};

export default HeroPhamLong;
