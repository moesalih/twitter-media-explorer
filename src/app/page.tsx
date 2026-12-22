import { TweetSearch } from "@/components/tweet-search";

export default function Home() {
  return (
    <main className="px-safe mx-auto flex min-h-dvh w-full max-w-2xl flex-col py-10 sm:py-16">
      <header className="mb-8 sm:mb-10">
        <h1 className="text-3xl font-bold tracking-tight text-balance sm:text-4xl">
          Twitter Media Explorer
        </h1>
        <p className="mt-3 text-base text-pretty text-muted-foreground sm:text-lg">
          Paste a tweet link to explore media from the people who retweeted it.
        </p>
      </header>

      <TweetSearch />
    </main>
  );
}
