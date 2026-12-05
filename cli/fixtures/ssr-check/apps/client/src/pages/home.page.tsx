import { createEffect, onMount } from 'solid-js';
import { cart } from '../components/cart.mts';

const startWidth = window.innerWidth;

export default function Home() {
  const title = document.title;
  onMount(() => localStorage.setItem('seen', '1'));
  createEffect(() => console.log(navigator.language));
  const handleScroll = () => window.scrollTo(0, startWidth);
  const bind = (el: HTMLElement) => el.addEventListener('click', () => location.reload());
  if (typeof window === 'undefined') return null;
  return (
    <button ref={bind} onClick={() => sessionStorage.clear()} on:focus={() => matchMedia('(min-width: 600px)')} onScroll={handleScroll}>
      {title}
      {cart.size}
    </button>
  );
}
