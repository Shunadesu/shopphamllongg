import { Link } from 'react-router-dom';
import { FiArrowUpRight } from 'react-icons/fi';

const DECORATIVE_CARDS = [
  'h-52 w-32 rounded-2xl border border-white/20 bg-white/10 shadow-2xl backdrop-blur-sm',
  'mt-10 h-52 w-32 rounded-2xl border border-white/20 bg-white/10 shadow-2xl backdrop-blur-sm',
  '-mt-8 h-52 w-32 rounded-2xl border border-white/20 bg-white/10 shadow-2xl backdrop-blur-sm',
];

const buttonClassName =
  'inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl px-5 text-sm font-extrabold shadow-md transition-all duration-200 hover:-translate-y-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:w-auto';

const PromoActionSection = () => (
  <section aria-labelledby="promo-action-title" className="py-8 md:py-12">
    <div className="container-custom">
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#172554] via-[#1D4ED8] to-[#2563EB] px-5 py-8 shadow-lg md:px-10 md:py-12">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          <div className="absolute -left-20 -top-20 h-64 w-64 rounded-full bg-white/10 blur-3xl" />
          <div className="absolute -bottom-24 left-1/3 h-56 w-56 rounded-full bg-sky-300/10 blur-3xl" />
        </div>

        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-16 top-1/2 hidden -translate-y-1/2 rotate-[-24deg] gap-4 opacity-60 lg:flex"
        >
          {DECORATIVE_CARDS.map((className, index) => (
            <div key={index} className={className} />
          ))}
        </div>

        <div className="relative z-10 max-w-2xl">
          <h2
            id="promo-action-title"
            className="text-xl font-extrabold leading-snug text-white md:text-3xl md:leading-tight"
          >
            Tài khoản FIFA Online uy tín,
            <br className="hidden sm:block" /> Nạp thẻ chiết khấu
          </h2>

          <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center">
            <Link
              to="/shop"
              className={`${buttonClassName} bg-white text-[#1E40AF] hover:bg-slate-100 sm:w-48`}
            >
              Xem tài khoản
              <FiArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </Link>

            <Link
              to="/profile?view=card-deposit"
              className={`${buttonClassName} border border-white/50 bg-white/10 text-white hover:bg-white/20 sm:w-40`}
            >
              Nạp thẻ
              <FiArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  </section>
);

export default PromoActionSection;
