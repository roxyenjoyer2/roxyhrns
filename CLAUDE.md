This project is called roxyhrns (roxy harness)
It's supposed to be a harness that is Roxy themed, with a few features I want.
This file will explain them. Feel free to edit it afterwards as you see fit but keep the original content.

This machine provides llama-swap with gemma 4 26b. You can add configs to, increasing the cpu offload for increasing ctx size,
or the other way around, however you see fit, or just use the present configs. You can also research other suited models and
download them, for example if the internet search requires other models. 

You could extend the pi harness, which is installed, or make our own one.

For the Roxy theme, you could read the Roxy terminal companion which is installed on this machine. You can also look at the repo:
https://github.com/roxyenjoyer2/roxytty
It'd be nice if you could incorporate a tiny Roxy avatar into the harness. I have bought aseprite to make the anims. I know aseprite
has cli available - maybe you could try making small anims yourself for the harness. Also colours which Roxy uses, etc.
I'd also very much like the llm to talk like Roxy. Perhaps you could make a sort of character card. You are sure to find plenty of
examples online, e.g. if you look for SillyTavern ones.

The idea is to provide an AI assistent via a harness. It should include all of the above and in particular the following feat list:
    - be Roxy themed
    - use a local LLM via llama-swap
    - be able to see files, search for them, read and write if requested (implement safety guards like for rm etc.)
    - be able to see desktop if requested
    - be able to search the internet
    - do commands (dangerous ones need review and permission)
    - all sensible features of claude code and pi (if you don't extend pi)
