// Footer: software-style footer (brand, product links, platform, contact, status bar)
// File location: src/components/Footer.jsx
import { Link } from "react-router-dom";

const PLATFORM = ["Order booking", "Secure checkout demo", "Live rider map", "Delivery updates"];

export default function Footer() {
  return (
    <footer className="footer">
      <div className="container">
        <div className="footer__grid">
          <div>
            <div className="footer__brand">
              <svg className="nav__icon" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 12h4l2-6 4 12 2-6h6" />
              </svg>
              <span>HealTrack</span>
            </div>
            <p className="footer__about">
              A simple, transparent way to book deliveries and follow each milestone from confirmation to doorstep.
            </p>
          </div>

          <nav aria-label="Product">
            <h4 className="footer__title">Product</h4>
            <ul className="footer__list">
              <li><a className="footer__link" href="#how-it-works">How it works</a></li>
              <li><a className="footer__link" href="#how-it-works">Delivery tracking</a></li>
              <li><Link className="footer__link" to="/console">Delivery console</Link></li>
            </ul>
          </nav>

          <div>
            <h4 className="footer__title">Platform</h4>
            <ul className="footer__list">
              {PLATFORM.map((name) => (
                <li className="footer__soon" key={name}>
                  {name}
                  <span className="footer__tag">Included</span>
                </li>
              ))}
            </ul>
          </div>

          <nav aria-label="Support">
            <h4 className="footer__title">Support</h4>
            <ul className="footer__list">
              <li><a className="footer__link" href="#contact">Contact us</a></li>
              <li><a className="footer__link" href="#top">Back to top</a></li>
            </ul>
          </nav>
        </div>

        <div className="footer__bottom">
          <span>HealTrack © 2026</span>
          <div className="footer__meta">
            <span className="mono">Customer experience</span>
            <span className="footer__env"><span className="dot dot--teal" />Demo environment</span>
            <span>Simulated rider, not real GPS</span>
          </div>
        </div>
      </div>
    </footer>
  );
}
