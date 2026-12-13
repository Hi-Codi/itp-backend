// 与 judgeserver/src/languages.ts 保持一致；修改语言时需同步两处
export interface JudgeLanguageInfo {
  image: string
  file: string
  compileCmd: string | null
  runCmd: string
}

export const JUDGE_LANGUAGES: Record<string, JudgeLanguageInfo> = {
  cpp: {
    image: 'hicodi-judge',
    file: 'main.cpp',
    compileCmd: 'g++ -O2 -std=c++14 -o main main.cpp',
    runCmd: './main'
  },
  python: {
    image: 'hicodi-judge',
    file: 'main.py',
    compileCmd: null,
    runCmd: 'python3 main.py'
  },
  java: {
    image: 'hicodi-judge',
    file: 'Main.java',
    compileCmd: 'javac Main.java',
    runCmd: 'java Main'
  },
  go: {
    image: 'hicodi-judge',
    file: 'main.go',
    compileCmd: 'go build -o main main.go',
    runCmd: './main'
  },
  rust: {
    image: 'hicodi-judge',
    file: 'main.rs',
    compileCmd: 'rustc -O -o main main.rs',
    runCmd: './main'
  },
  pascal: {
    image: 'hicodi-judge',
    file: 'main.pas',
    compileCmd: 'fpc -O2 main.pas -omain',
    runCmd: './main'
  }
}
