import Listing from '@/components/shop/Listing';

export default function Shop() {
  return (
    <div className="page">
      <div className="shop-head">
        <p className="eyebrow muted">The complete collection</p>
        <h1 className="h1 mt-8">Shop <span className="italic">all</span></h1>
      </div>
      <Listing />
    </div>
  );
}
