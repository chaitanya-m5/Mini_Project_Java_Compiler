// Debug 1: Lexical error (invalid character)
// Expected: the lexer reports '#' as an unknown character, skips it and the rest still compiles
public class LexicalError {
    public static void main(String[] args) {
        int a = 5;
        int b = 3 # ;
        System.out.println(a + b);
    }
}
