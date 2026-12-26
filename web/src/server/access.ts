export type Context = {
  request:Request;
  env:{
    SITE_PASSWORD?:string;
    INGEST_TOKEN?:string;
    LIVE:{
      get(key:string):Promise<{body:ReadableStream}|null>;
      put(key:string, value:string):Promise<unknown>;
    };
  };
  next():Promise<Response>;
};

const digest = async(text:string)=>new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)));

// Compares digests in full, so the time taken says nothing about how much of a guess was right.
export async function matches(given:string|null, expected:string) {
  const [a,b] = await Promise.all([digest(given ?? ''),digest(expected)]);
  return a.reduce((difference,byte,i)=>difference|(byte^b[i]),0)===0;
}
